import { useCallback, useRef, useState } from 'react';
import { mobileError, type MobileApi } from '@/api/client';
import { useSession } from '@/api/session';
export function useMutation() {
  const { api } = useSession();
  const locked = useRef(false);
  const [state, setState] = useState<{ api: MobileApi | null; busy: boolean; error?: string }>({
    api: null,
    busy: false,
  });
  const run = useCallback(
    async (action: (client: MobileApi) => Promise<void>) => {
      if (!api || locked.current) return;
      locked.current = true;
      setState({ api, busy: true });
      try {
        await action(api);
        setState({ api, busy: false });
      } catch (error) {
        setState({ api, busy: false, error: mobileError(error) });
      } finally {
        locked.current = false;
      }
    },
    [api],
  );
  return {
    run,
    busy: state.api === api && state.busy,
    error: state.api === api ? state.error : undefined,
  };
}
