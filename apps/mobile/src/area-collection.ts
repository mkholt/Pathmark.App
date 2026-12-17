import { tracking } from '@/tracking';
import { sharedCoverageAlertSettings } from '@/shared-coverage-alert-settings';
import { getSharedCoverageWarningStore } from '@/tracking-store';
import { participantStore } from '@/participant';
import { cachedMapPacket } from '@/map-cache';
import type { MapPacket } from '@pathmark/maps';
import { shareForOwner, type CachedArea } from '@/participant-store';
import { walkShareRejection, type MobileApi, type Session } from '@/api/client';
export function areaCompatible(area: CachedArea, packet: MapPacket | null) {
  return (
    !!area.graph &&
    !!packet &&
    packet.matcher.graph.source.kind === 'osm' &&
    area.graph.id === packet.descriptor.id &&
    area.graph.graphFingerprint === packet.descriptor.graphFingerprint &&
    area.graph.policyFingerprint === packet.descriptor.policyFingerprint &&
    area.graph.settingsFingerprint === packet.descriptor.settingsFingerprint
  );
}
export async function startArea(
  origin: string,
  session: Pick<Session, 'id' | 'isAdmin'>,
  area: CachedArea,
  { mutePhoneAlertForWalk = false, recordGps = false } = {},
) {
  if (recordGps && !session.isAdmin)
    throw new Error('GPS debugging requires an administrator account.');
  const packet = area.graph ? await cachedMapPacket(area.graph.id) : null;
  if (!areaCompatible(area, packet) || !area.isWalker || !packet)
    throw new Error('Refresh this area or join as a walker before starting.');
  const db = await participantStore(origin);
  return tracking.startTracking(
    packet,
    async (state) => {
      await (
        await getSharedCoverageWarningStore()
      ).begin(
        state.sessionId,
        packet.descriptor.graphFingerprint,
        packet.matcher.requiredChunkIds,
        area.sharedChunkIds,
        await sharedCoverageAlertSettings.forWalk(mutePhoneAlertForWalk),
      );
      await db.begin(session.id, area, state.sessionId, state.startedAtMs);
    },
    recordGps,
  );
}
export async function sharePending(
  origin: string,
  owner: string,
  api: MobileApi,
  localId?: string,
) {
  const store = await participantStore(origin);
  return shareForOwner(
    store,
    owner,
    () => api.getSession.query(),
    (payload) => api.submitCoverage.mutate(payload),
    localId,
    walkShareRejection,
  );
}
