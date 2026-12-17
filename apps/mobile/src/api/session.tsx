import { useFocusEffect } from 'expo-router';
import { fetch as nativeFetch } from 'expo/fetch';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { TRPCClientError } from '@trpc/client';
import { participantStore } from '@/participant';
import { connectionStore } from '@/connection-store';
import {
  createMobileApi,
  singleFlight,
  mobileError,
  type MobileApi,
  type Session,
} from '@/api/client';

type Auth = {
  origin: string | null | undefined;
  setupError: string;
  loadConnection: () => Promise<void>;
  saveConnection: (origin: string) => Promise<void>;
  resetConnection: () => Promise<void>;
  session: Session | null;
  api: MobileApi | null;
  loading: boolean;
  offline: boolean;
  error: string;
  signIn: () => Promise<void>;
  retry: () => Promise<void>;
  signOut: () => Promise<void>;
};
const AuthContext = createContext<Auth | null>(null);
export function useSession() {
  const value = use(AuthContext);
  if (!value) throw new Error('Session provider is missing.');
  return value;
}
export function SessionProvider({ children }: { children: ReactNode }) {
  const [origin, setOrigin] = useState<string | null>();
  const [setupError, setSetupError] = useState('');
  const loadConnection = useCallback(async () => {
    await connectionStore.origin().then(
      (value) => {
        setOrigin(value);
        setSetupError('');
      },
      () => setSetupError('The saved server address could not be read. Try again.'),
    );
  }, []);
  useEffect(() => {
    void loadConnection();
  }, [loadConnection]);
  const [session, setSession] = useState<Session | null>(null);
  const [api, setApi] = useState<MobileApi | null>(null);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const running = useRef(false);
  const enabled = useRef(false);
  const connect = useCallback(
    async (interactive = false) => {
      if (!origin || running.current) return;
      running.current = true;
      const revision = ++generation.current;
      setLoading(true);
      setError('');
      let client: MobileApi | undefined;
      let verifiedOnline = false;
      let subject: string | undefined;
      try {
        if (process.env.EXPO_OS === 'web')
          throw new Error('Use the web workspace for browser sign-in.');
        if (!interactive && !(await connectionStore.hasVerified(origin))) return;
        const clientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim();
        if (!clientId) throw new Error('Google sign-in is not configured in this build.');
        GoogleSignin.configure({ webClientId: clientId });
        if (!interactive && !GoogleSignin.hasPreviousSignIn()) return;
        enabled.current = true;
        client = createMobileApi(
          origin,
          singleFlight(async () => {
            if (!enabled.current || generation.current !== revision)
              throw new Error('Session ended.');
            const restored = await GoogleSignin.signInSilently();
            if (
              restored.type !== 'success' ||
              !restored.data.idToken ||
              (subject !== undefined && restored.data.user.id !== subject)
            ) {
              enabled.current = false;
              setApi(null);
              setSession(null);
              setError(
                'The signed-in account changed. Sign in again; local walks stay with their original account.',
              );
              void participantStore(origin)
                .then((store) => store.clearAccount())
                .catch(() => undefined);
              throw new Error('Sign in again.');
            }
            if (!enabled.current || generation.current !== revision)
              throw new Error('Session ended.');
            return restored.data.idToken;
          }),
          () => {
            if (generation.current !== revision) return;
            enabled.current = false;
            setApi(null);
            setSession(null);
            setOffline(false);
            setError('Your session expired. Sign in again. Local walks remain on this device.');
            void participantStore(origin)
              .then((store) => store.clearAccount())
              .catch(() => undefined);
          },
          nativeFetch,
        );
        await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: interactive });
        const result = interactive
          ? await GoogleSignin.signIn()
          : await GoogleSignin.signInSilently();
        if (result.type !== 'success') {
          enabled.current = false;
          return;
        }
        subject = result.data.user.id;
        const verified = await client.getSession.query();
        verifiedOnline = true;
        if (generation.current === revision && enabled.current) {
          await (await participantStore(origin)).cacheAccount(result.data.user.id, verified);
          if (interactive) await connectionStore.markVerified(origin);
          setSession(verified);
          setApi(client);
          setOffline(false);
        }
      } catch (cause) {
        const status =
          cause instanceof TRPCClientError
            ? (cause.data as { httpStatus?: number } | undefined)?.httpStatus
            : undefined;
        // Only the SDK's same saved account can open its last verified offline cache. The server
        // remains authoritative for every read/mutation; denied credentials never use this fallback.
        const current = process.env.EXPO_OS !== 'web' ? GoogleSignin.getCurrentUser() : null;
        subject ??= current?.user.id;
        const cached =
          !verifiedOnline &&
          !interactive &&
          client &&
          enabled.current &&
          status !== 401 &&
          status !== 403 &&
          current
            ? await (await participantStore(origin)).account(current.user.id).catch(() => null)
            : null;
        if (generation.current === revision) {
          if (cached && client) {
            setSession(cached);
            setApi(client);
            setOffline(true);
          } else
            setError(
              status === 403
                ? 'This Google account does not have beta access. Ask a Pathmark admin to add your Google account email.'
                : 'Sign-in could not complete. Check your connection, API origin and Google configuration, then retry.',
            );
        }
      } finally {
        running.current = false;
        if (generation.current === revision) setLoading(false);
      }
    },
    [origin],
  );
  useEffect(() => {
    void connect();
  }, [connect]);
  const signOut = async () => {
    if (!origin || running.current) return;
    running.current = true;
    setLoading(true);
    enabled.current = false;
    generation.current++;
    setApi(null);
    setSession(null);
    setError('');
    setOffline(false);
    try {
      const results = await Promise.allSettled([
        participantStore(origin).then((store) => store.clearAccount()),
        GoogleSignin.signOut(),
      ]);
      if (results.some((result) => result.status === 'rejected'))
        throw new Error('Cleanup incomplete.');
    } catch {
      setError(
        'Private screens were cleared. Device/provider cleanup failed; retry sign-out before leaving the device.',
      );
      throw new Error('Provider sign-out failed.');
    } finally {
      running.current = false;
      setLoading(false);
    }
  };
  async function saveConnection(value: string) {
    if (origin !== null || running.current) return;
    running.current = true;
    try {
      await connectionStore.save(value);
      setLoading(true);
      setOrigin(value);
    } finally {
      running.current = false;
    }
  }
  async function resetConnection() {
    if (!origin || session || running.current) return;
    running.current = true;
    setLoading(true);
    setError('');
    setApi(null);
    setOffline(false);
    enabled.current = false;
    generation.current++;
    try {
      await (await participantStore(origin)).clearAccount();
      await connectionStore.reset();
      setOrigin(null);
    } catch {
      setError('The server address could not be reset. Try again.');
    } finally {
      running.current = false;
      setLoading(false);
    }
  }
  return (
    <AuthContext
      value={{
        origin,
        setupError,
        loadConnection,
        saveConnection,
        resetConnection,
        session,
        api,
        loading,
        offline,
        error,
        signIn: () => connect(true),
        retry: () => connect(),
        signOut,
      }}
    >
      {children}
    </AuthContext>
  );
}
export function useResource<T>(load: (api: MobileApi, signal: AbortSignal) => Promise<T>) {
  const { api } = useSession();
  const [state, setState] = useState<{
    api: MobileApi;
    data?: T;
    error?: string;
    loading: boolean;
  }>();
  const [revision, setRevision] = useState(0);
  useFocusEffect(
    useCallback(() => {
      void revision; // Refresh invalidation while this route is focused.
      if (!api) return;
      const controller = new AbortController();
      setState({ api, loading: true });
      void load(api, controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) setState({ api, data, loading: false });
        })
        .catch((cause) => {
          if (!controller.signal.aborted)
            setState({ api, error: mobileError(cause), loading: false });
        });
      return () => controller.abort();
    }, [api, load, revision]),
  );
  const current = api && state?.api === api ? state : undefined;
  return {
    data: current?.data,
    error: current?.error,
    loading: current?.loading ?? !!api,
    reload: () => setRevision((x) => x + 1),
  };
}
