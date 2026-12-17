import type { GraphPackage } from '../../packages/graph-codec/src/types.ts';
import { canonicalJson } from '../../packages/graph-codec/src/index.ts';
import { sha256 } from '../artifact.ts';
import {
  RollingMatcher,
  DEFAULT_ROLLING_OPTIONS,
} from '../../packages/offline-matcher/src/rolling.ts';
import type { RollingOptions } from '../../packages/offline-matcher/src/rolling.ts';
import { matchOffline } from '../../packages/offline-matcher/src/index.ts';
import type { ReviewedPathCoverage } from '../../packages/offline-matcher/src/coverage-relevance.ts';
import { projectFix } from '../../apps/mobile/src/matching/project-fix.ts';
import { readPhoneRecording } from './phone-recording.ts';
export async function replayRollingPhone(
  graph: GraphPackage,
  lines: AsyncIterable<string>,
  policy: ReviewedPathCoverage,
  options: Partial<RollingOptions> = {},
  relinkGraph = false,
) {
  const { header, events } = await readPhoneRecording(lines);
  const graphFingerprint = sha256(canonicalJson(graph));
  if (graphFingerprint !== header.graphFingerprint && !relinkGraph)
    throw new Error('Graph mismatch; relinking must be explicit');
  let matcher = new RollingMatcher(graph, header.walkId, policy, options),
    previousOwner = '',
    lastTimestamp = 0,
    peak = 0,
    maxMs = 0,
    totalMs = 0,
    rejectedTimes = 0;
  const offlineFixes: ReturnType<typeof projectFix>[] = [],
    ticks: {
      batch: number;
      receivedAtMs: number;
      confirmedIds: number[];
      bufferedFixes: number;
    }[] = [];
  const grouped = new Map<number, typeof events>();
  for (const event of events) {
    const batch = grouped.get(event.batchNumber) ?? [];
    batch.push(event);
    grouped.set(event.batchNumber, batch);
  }
  let restores = 0;
  for (const [batchNumber, batch] of grouped) {
    if (previousOwner && previousOwner !== batch[0].owner) {
      matcher = RollingMatcher.restore(graph, header.walkId, matcher.checkpoint(), policy, options);
      restores++;
    }
    previousOwner = batch[0].owner;
    const before = matcher.checkpoint().confirmedChunkIds.length,
      started = performance.now();
    for (const row of batch.slice(0, 512)) {
      const e = row.event,
        timestamp = e.timestamp;
      if (
        timestamp === null ||
        timestamp < header.startedAtMs ||
        timestamp <= lastTimestamp ||
        timestamp > row.receivedAtMs + 5000
      ) {
        rejectedTimes++;
        continue;
      }
      lastTimestamp = timestamp;
      const fix = projectFix({
        timestamp,
        latitude: e.coords.latitude ?? NaN,
        longitude: e.coords.longitude ?? NaN,
        accuracy: e.coords.accuracy,
        mocked: e.mocked,
      });
      offlineFixes.push(fix);
      matcher.ingest(fix);
      peak = Math.max(peak, matcher.stats().bufferedFixes);
    }
    const duration = performance.now() - started;
    maxMs = Math.max(maxMs, duration);
    totalMs += duration;
    const checkpoint = matcher.checkpoint();
    if (checkpoint.confirmedChunkIds.length !== before)
      ticks.push({
        batch: batchNumber,
        receivedAtMs: batch[0].receivedAtMs,
        confirmedIds: checkpoint.confirmedChunkIds,
        bufferedFixes: matcher.stats().bufferedFixes,
      });
  }
  const beforeStop = matcher.checkpoint();
  matcher.seal();
  const barrier = matcher.checkpoint();
  const finalStart = performance.now();
  matcher.finalize();
  const afterStop = matcher.checkpoint();
  const tailMs = performance.now() - finalStart;
  const full = matchOffline(graph, offlineFixes, {}, [], policy);
  const sum = (ids: number[]) =>
    ids.reduce((n, id) => {
      const c = graph.chunks[id - 1];
      return n + c.endM - c.startM;
    }, 0);
  return {
    summary: {
      schemaVersion: 1,
      kind: 'streaming-HMM-validation-not-ground-truth',
      recordedBuild: header.buildRevision,
      recordedMatcher: header.matcherProfile,
      graphFingerprint,
      recordedGraphFingerprint: header.graphFingerprint,
      graphRelinked: graphFingerprint !== header.graphFingerprint,
      profile: 'rolling-roadway-hmm-v1',
      options: { ...DEFAULT_ROLLING_OPTIONS, ...options },
      policyFingerprint: afterStop.policyFingerprint,
      settingsFingerprint: afterStop.settingsFingerprint,
      rawEvents: events.length,
      batches: grouped.size,
      timestampRejected: rejectedTimes,
      restores,
      peakBufferedFixes: peak,
      totalMatchingMs: Math.round(totalMs),
      maxBatchMs: Math.round(maxMs),
      finalTailMs: Math.round(tailMs),
      analyses: afterStop.analyses,
      abstentions: afterStop.abstentions,
      confirmedBeforeStop: beforeStop.confirmedChunkIds.length,
      confirmedAfterStop: afterStop.confirmedChunkIds.length,
      confirmedPieceLengthM: sum(afterStop.confirmedChunkIds),
      fullWalkPieces: full.relevanceTrajectoryConfidentChunkIds.length,
      onlyRollingIds: afterStop.confirmedChunkIds.filter(
        (id) => !full.relevanceTrajectoryConfidentChunkIds.includes(id),
      ),
      onlyFullWalkIds: full.relevanceTrajectoryConfidentChunkIds.filter(
        (id) => !afterStop.confirmedChunkIds.includes(id),
      ),
      tailState: afterStop.tailState,
      limitations:
        'Finite-window confidence can differ from full-walk confidence; virtual timing is not physical Android/OEM performance or independent ground truth.',
      pilotGatePassed: false,
    },
    beforeStop,
    barrier,
    afterStop,
    ticks,
    fullWalkComparison: {
      ids: full.relevanceTrajectoryConfidentChunkIds,
      intervals: full.relevanceTrajectoryIntervals,
    },
  };
}
