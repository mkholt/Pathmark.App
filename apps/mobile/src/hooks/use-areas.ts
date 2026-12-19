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
        if (offline && owner && origin)
          return (await (await participantStore(origin)).areas(owner)).filter(
            (area) => !!area.graph,
          );
        try {
          return (await api.listMaps.query({ includePreviews: true }, { signal })).filter(
            (area) => !!area.graphId,
          );
        } catch (error) {
          if (!owner || !origin || !canUseOfflineCache(error) || signal.aborted) throw error;
          return (await (await participantStore(origin)).areas(owner)).filter(
            (area) => !!area.graph,
          );
        }
      },
      [owner, offline, origin],
    ),
  );
}
