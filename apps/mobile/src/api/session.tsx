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
import type { AppRouter } from '@pathmark/api/router';
import { participantStore } from '@/participant';
import { connectionStore } from '@/connection-store';
import { tracking } from '@/tracking';
import { stopFailureMessage } from '@/tracking-controller';
import {
  signInTrace,
  type SessionEndReason,
  type SignInFailure,
  type SignInReport,
} from '@/api/sign-in-diagnostics';
import {
  activeSession,
  createMobileApi,
  singleFlight,
  mobileError,
  type ActiveSession,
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
  signInReport: SignInReport | null;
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
  const [active, setActive] = useState<ActiveSession | null>(null);
  const session = active?.session ?? null;
  const api = active?.api ?? null;
  const offline = active?.offline ?? false;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [signInReport, setSignInReport] = useState<SignInReport | null>(null);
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
      const attempt = interactive ? signInTrace(setSignInReport) : undefined;
      let trace = attempt; // Record transport stages only during the initial session check.
      const isCurrent = () => enabled.current && generation.current === revision;
      const endSession = (code: SessionEndReason) => {
        if (!isCurrent()) return;
        enabled.current = false;
        setActive(null);
        attempt?.sessionEnded(code);
        setError(
          code === 'UNAUTHORIZED'
            ? 'Pathmark rejected the session. Sign in again. Local walks remain on this device.'
            : code === 'ACCOUNT_MISMATCH'
              ? 'The signed-in account changed. Sign in again; local walks stay with their original account.'
              : 'Google could not restore your sign-in. Sign in again. Local walks remain on this device.',
        );
        void participantStore(origin)
          .then((store) => store.clearAccount())
          .catch(() => undefined);
      };
      let reason: SignInFailure | undefined;
      trace?.start('configuration');
      try {
        if (process.env.EXPO_OS === 'web')
          throw new Error('Use the web workspace for browser sign-in.');
        if (!interactive && !(await connectionStore.hasVerified(origin))) return;
        const clientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim();
        if (!clientId) {
          reason = 'CLIENT_ID_MISSING';
          throw new Error('Google sign-in is not configured in this build.');
        }
        GoogleSignin.configure({ webClientId: clientId });
        if (!interactive && !GoogleSignin.hasPreviousSignIn()) return;
        enabled.current = true;
        client = createMobileApi(
          origin,
          singleFlight(async () => {
            if (!isCurrent()) throw new Error('Session ended.');
            const restored = await GoogleSignin.signInSilently();
            if (!isCurrent()) throw new Error('Session ended.');
            if (
              restored.type !== 'success' ||
              !restored.data.idToken ||
              (subject !== undefined && restored.data.user.id !== subject)
            ) {
              const code =
                restored.type !== 'success'
                  ? 'SIGN_IN_REQUIRED'
                  : !restored.data.idToken
                    ? 'NO_ID_TOKEN'
                    : 'ACCOUNT_MISMATCH';
              if (trace) reason = code;
              endSession(code);
              throw new Error('Sign in again.');
            }
            return restored.data.idToken;
          }),
          () => endSession('UNAUTHORIZED'),
          async (url, init) => {
            trace?.start('pathmark-request');
            const response = await nativeFetch(url, init);
            trace?.start('pathmark-response', response.status);
            return response;
          },
        );
        trace?.start('play-services');
        if (!(await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: interactive }))) {
          reason = 'PLAY_SERVICES_NOT_AVAILABLE';
          throw new Error('Google Play Services unavailable.');
        }
        trace?.start('google-sign-in');
        const result = interactive
          ? await GoogleSignin.signIn()
          : await GoogleSignin.signInSilently();
        if (result.type !== 'success') {
          trace?.cancel();
          enabled.current = false;
          return;
        }
        subject = result.data.user.id;
        trace?.start('google-session-token');
        const verified = await client.getSession.query();
        if (!verified) throw new Error('Pathmark returned no session.');
        verifiedOnline = true;
        if (generation.current === revision && enabled.current) {
          trace?.start('local-account-save');
          await (await participantStore(origin)).cacheAccount(result.data.user.id, verified);
          if (interactive) {
            trace?.start('local-server-save');
            await connectionStore.markVerified(origin);
          }
          trace?.start('session-active');
          setActive(activeSession(verified, client));
          trace?.complete();
        }
      } catch (cause) {
        const rpcError =
          cause instanceof TRPCClientError ? (cause as TRPCClientError<AppRouter>) : undefined;
        const data = rpcError?.data;
        const status = data?.httpStatus;
        const rejection =
          data?.code === 'UNAUTHORIZED' || data?.code === 'FORBIDDEN' ? data.code : undefined;
        // The tRPC link wraps SDK errors from its token callback. Report the allowlisted SDK code.
        trace?.fail(rpcError ? rpcError.cause : cause, reason ?? rejection);
        // Only the SDK's same saved account can open its last verified offline cache. The server
        // remains authoritative for every read/mutation; denied credentials never use this fallback.
        let cached: Session | null = null;
        if (
          !verifiedOnline &&
          !interactive &&
          client &&
          enabled.current &&
          status !== 401 &&
          status !== 403 &&
          process.env.EXPO_OS !== 'web'
        ) {
          try {
            const current = GoogleSignin.getCurrentUser();
            subject ??= current?.user.id;
            if (current) cached = await (await participantStore(origin)).account(current.user.id);
          } catch {
            // An unavailable SDK account or local store must not mask the original failure.
          }
        }
        if (generation.current === revision) {
          if (cached && client) {
            setActive(activeSession(cached, client, true));
          } else
            setError(
              status === 403
                ? 'This Google account does not have beta access. Ask a Pathmark admin to add your Google account email.'
                : interactive
                  ? 'Sign-in could not complete. Open Sign-in diagnostics to see where it stopped.'
                  : 'Sign-in could not complete. Try Continue with Google.',
            );
        }
      } finally {
        trace = undefined; // Later API calls must not update this attempt.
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
    setError('');
    let collectionStopped = false;
    try {
      await tracking.withWalkStopped(async () => {
        collectionStopped = true;
        enabled.current = false;
        generation.current++;
        setActive(null);
        setSignInReport(null);
        const results = await Promise.allSettled([
          participantStore(origin).then((store) => store.clearAccount()),
          GoogleSignin.signOut(),
        ]);
        if (results.some((result) => result.status === 'rejected'))
          throw new Error('Cleanup incomplete.');
      });
    } catch (failure) {
      setError(
        collectionStopped
          ? 'Private screens were cleared. Device/provider cleanup failed; retry sign-out before leaving the device.'
          : `Could not sign out. ${stopFailureMessage(failure)}`,
      );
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
    setSignInReport(null);
    setActive(null);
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
        signInReport,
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
    load: typeof load;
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
      setState((previous) => ({
        api,
        load,
        loading: true,
        data: previous?.api === api && previous.load === load ? previous.data : undefined,
      }));
      void load(api, controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) setState({ api, load, data, loading: false });
        })
        .catch((cause) => {
          if (!controller.signal.aborted)
            setState({ api, load, error: mobileError(cause), loading: false });
        });
      return () => controller.abort();
    }, [api, load, revision]),
  );
  const current = api && state?.api === api && state.load === load ? state : undefined;
  return {
    data: current?.data,
    error: current?.error,
    loading: current?.loading ?? !!api,
    reload: () => setRevision((x) => x + 1),
  };
}
