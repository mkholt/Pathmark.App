/// <reference lib="webworker" />
import { metricProjection } from '../../../packages/graph-codec/src/projection.ts';
import { RollingMatcher } from '../../../packages/offline-matcher/src/rolling.ts';
import type { RouterInputs, RouterOutputs } from './client.ts';
import type { TrackPoint } from './gpx.ts';

export interface MatchRequest {
  mapId: string;
  packet: RouterOutputs['getMapBundle'];
  segments: TrackPoint[][];
}
export interface MatchResult {
  payload: RouterInputs['submitCoverage'];
  lengthM: number;
}

async function match({ mapId, packet, segments }: MatchRequest): Promise<MatchResult> {
  const { graph } = packet.matcher;
  const {
    id: graphId,
    graphFingerprint,
    policyFingerprint,
    settingsFingerprint,
  } = packet.descriptor;
  const projection = metricProjection(graph.metricSrid);
  const [west, south, east, north] = packet.overlay.bounds;
  // Reject distant fixes before UTM projection. The margin leaves room for nearby context paths;
  // this is only a projection guard, not a rule for matching a fix to a roadway.
  const margin = 0.05;
  const ids = new Set<number>();
  let startedAtMs = Infinity,
    stoppedAtMs = 0;
  for (const points of segments) {
    // Match each recorded segment separately. No connection is inferred across segment boundaries.
    const matcher = new RollingMatcher(graph, 'gpx-preview', packet.policy);
    for (const point of points) {
      const [x, y] =
        point.latitude >= Math.max(-80, south - margin) &&
        point.latitude <= Math.min(84, north + margin) &&
        point.longitude >= west - margin &&
        point.longitude <= east + margin
          ? projection.forward([point.longitude, point.latitude])
          : [NaN, NaN];
      // Standard GPX does not provide measured horizontal accuracy in metres.
      matcher.ingest({ x, y, timestampMs: point.time, accuracyM: 15, mocked: false });
    }
    matcher.seal();
    matcher.finalize();
    const result = matcher.checkpoint();
    if (
      result.graphFingerprint !== graphFingerprint ||
      result.policyFingerprint !== policyFingerprint ||
      result.settingsFingerprint !== settingsFingerprint
    )
      throw new Error('Map and matcher identities differ.');
    for (const id of result.confirmedChunkIds) ids.add(id);
    startedAtMs = Math.min(startedAtMs, points[0].time);
    stoppedAtMs = Math.max(stoppedAtMs, points[points.length - 1].time);
  }
  const confirmedChunkIds = [...ids].sort((a, b) => a - b);
  const report = {
    mapId,
    graphId,
    graphFingerprint,
    policyFingerprint,
    settingsFingerprint,
    startedAtMs,
    stoppedAtMs,
    confirmedChunkIds,
  };
  // Stable across retries/reimports. Hash only the derived report, never the file or its points.
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(report)),
  );
  const localWalkId = `gpx-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  const lengthM = graph.chunks.reduce(
    (n, chunk) => n + (ids.has(chunk.id) ? chunk.endM - chunk.startM : 0),
    0,
  );
  return { payload: { ...report, localWalkId }, lengthM };
}
const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = (event: MessageEvent<MatchRequest>) => {
  void match(event.data).then(
    (result) => worker.postMessage(result),
    () => worker.postMessage(null),
  );
};
