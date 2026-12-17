import { useCallback } from 'react';
import { canUseOfflineCache, type MobileApi } from '@/api/client';
import { useResource, useSession } from '@/api/session';
import { participantStore } from '@/participant';

export function useAreas() {
  const { session, offline, origin } = useSession();
  const owner = session?.id;
  return useResource(
    useCallback(
      async (api: MobileApi, signal: AbortSignal) => {
        if (offline && owner && origin) return (await participantStore(origin)).areas(owner);
        try {
          return await api.listMaps.query(undefined, { signal });
        } catch (error) {
          if (!owner || !origin || !canUseOfflineCache(error) || signal.aborted) throw error;
          return (await participantStore(origin)).areas(owner);
        }
      },
      [owner, offline, origin],
    ),
  );
}
