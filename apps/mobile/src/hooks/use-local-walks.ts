import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useSession } from '@/api/session';
import { participantStore } from '@/participant';
import type { LocalAreaWalk } from '@/participant-store';
export function useLocalWalks() {
  const { session, origin } = useSession();
  const owner = session?.id;
  const [state, setState] = useState<{
    owner: string;
    origin: string;
    walks: LocalAreaWalk[];
    error: string;
  }>();
  const [revision, setRevision] = useState(0);
  useFocusEffect(
    useCallback(() => {
      void revision; // Refresh invalidation while this route is focused.
      if (!owner || !origin) return;
      let active = true;
      const refresh = async () => {
        try {
          const walks = await (await participantStore(origin)).walks(owner);
          if (active) setState({ owner, origin, walks, error: '' });
        } catch {
          if (active)
            setState({
              owner,
              origin,
              walks: [],
              error: 'Local walk records could not be read. Retry before starting another walk.',
            });
        }
      };
      void refresh();
      const timer = setInterval(() => {
        void refresh();
      }, 2000);
      return () => {
        active = false;
        clearInterval(timer);
      };
    }, [owner, revision, origin]),
  );
  const current = state && state.owner === owner && state.origin === origin ? state : undefined;
  return {
    walks: current?.walks ?? [],
    error: current?.error ?? '',
    loading: !!owner && !!origin && !current,
    reload: () => setRevision((n) => n + 1),
  };
}
