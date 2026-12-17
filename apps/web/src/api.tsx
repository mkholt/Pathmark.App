import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { createApi, apiErrorMessage, type SessionView } from './client';

export const SessionContext = createContext<{
  session: SessionView;
  expired: () => void;
} | null>(null);
export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error('A signed-in session is required.');
  return value;
}
export function useApi() {
  const { session, expired } = useSession();
  return useMemo(() => createApi(session.csrfToken, expired), [session.csrfToken, expired]);
}
// tRPC owns the transport and inferred types; this hook only manages UI state.
export function useResource<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((r) => r + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    void load(controller.signal)
      .then((value) => {
        if (active) {
          setData(value);
          setError(undefined);
          setLoading(false);
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(apiErrorMessage(cause));
          setLoading(false);
        }
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [load, revision]);
  return { data, error, loading, reload };
}
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (cause) {
      setError(apiErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, clearError: () => setError(undefined) };
}
