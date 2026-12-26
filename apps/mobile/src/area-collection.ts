import { tracking } from '@/tracking';
import { sharedCoverageAlertSettings } from '@/shared-coverage-alert-settings';
import { getSharedCoverageWarningStore } from '@/tracking-store';
import { participantStore } from '@/participant';
import { cachedMapPacket } from '@/map-cache';
import { routeRoadways, selectedMapRoute, type RouteSelection } from '@/maps/route-roadways';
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
  {
    mutePhoneAlertForWalk = false,
    recordGps = false,
    selection,
  }: {
    mutePhoneAlertForWalk?: boolean;
    recordGps?: boolean;
    selection?: RouteSelection;
  } = {},
) {
  if (recordGps && !session.isAdmin)
    throw new Error('GPS debugging requires an administrator account.');
  return tracking.startTracking(async () => {
    const packet = area.graph ? await cachedMapPacket(area.graph.id) : null;
    if (!areaCompatible(area, packet) || !area.isWalker || !packet)
      throw new Error('Refresh this area or join as a walker before starting.');
    const route = selectedMapRoute(area.routePlan, selection);
    if (selection && (!route || !routeRoadways(packet.overlay, route.chunkIds)))
      throw new Error('Choose a route from this area again before starting.');
    const db = await participantStore(origin);
    return {
      packet,
      prepare: async (state) => {
        await (
          await getSharedCoverageWarningStore()
        ).begin(
          state.sessionId,
          packet.descriptor.graphFingerprint,
          route?.chunkIds ?? packet.matcher.requiredChunkIds,
          area.sharedChunkIds,
          await sharedCoverageAlertSettings.forWalk(mutePhoneAlertForWalk),
        );
        await db.begin(session.id, area, state.sessionId, state.startedAtMs, route);
      },
    };
  }, recordGps);
}
// Serialize local outbox changes across screens so a pending walk cannot be removed while
// its upload is being acknowledged. Stop and collection use a separate lifecycle.
const outboxUpdates = new Map<string, Promise<unknown>>();
function updateOutbox<T>(origin: string, owner: string, update: () => Promise<T>) {
  const key = JSON.stringify([origin, owner]);
  const previous = outboxUpdates.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(update);
  outboxUpdates.set(key, next);
  return next.finally(() => {
    if (outboxUpdates.get(key) === next) outboxUpdates.delete(key);
  });
}
export function discardPending(origin: string, owner: string, localId: string) {
  return updateOutbox(origin, owner, async () =>
    (await participantStore(origin)).discard(owner, localId),
  );
}
export function removeUploadedWalkCopy(origin: string, owner: string, receiptId: string) {
  return updateOutbox(origin, owner, async () =>
    (await participantStore(origin)).removeUploadedCopy(owner, receiptId),
  );
}
export function sharePending(origin: string, owner: string, api: MobileApi, localId: string) {
  return updateOutbox(origin, owner, async () =>
    shareForOwner(
      await participantStore(origin),
      owner,
      () => api.getSession.query(),
      (payload) => api.submitCoverage.mutate(payload),
      localId,
      walkShareRejection,
    ),
  );
}
