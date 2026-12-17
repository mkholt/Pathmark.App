import { cacheMapPacket, cachedMapPacket } from '@/map-cache';
import { canUseOfflineCache } from '@/api/client';
import { useCallback } from 'react';
import { useResource, useSession } from '@/api/session';
import type { MobileApi } from '@/api/client';
import { participantStore } from '@/participant';
import { fetchAndCacheArea } from '@/participant-store';
export function useArea(id: string) {
  const { session, offline, origin } = useSession();
  const owner = session?.id;
  return useResource(
    useCallback(
      async (api: MobileApi, signal: AbortSignal) => {
        if (!owner || !origin) throw new Error('Sign in.');
        const store = await participantStore(origin);
        if (offline) {
          const area = await store.area(owner, id);
          if (!area) throw new Error('Area not saved offline.');
          const packet = area.graph ? await cachedMapPacket(area.graph.id) : null;
          return { area, offline: true, packet };
        }
        const result = await fetchAndCacheArea(
          store,
          owner,
          id,
          () => api.getArea.query({ id }, { signal }),
          (error) => !signal.aborted && canUseOfflineCache(error),
        );
        let packet = result.area.graph ? await cachedMapPacket(result.area.graph.id) : null;
        if (!packet && result.area.graph && !result.offline)
          packet = await cacheMapPacket(
            await api.getMapBundle.query({ id, graphId: result.area.graph.id }, { signal }),
          );
        return { ...result, packet };
      },
      [owner, id, offline, origin],
    ),
  );
}
