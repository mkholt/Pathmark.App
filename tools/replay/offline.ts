import type { ReviewedPathCoverage } from '../../packages/offline-matcher/src/coverage-relevance.ts';
import type { GraphPackage } from '../../packages/graph-codec/src/types.ts';
import type { Fix } from '../../packages/matcher/src/index.ts';
import { canonicalJson } from '../../packages/graph-codec/src/index.ts';
import { matchOffline, OFFLINE_HMM_VERSION } from '../../packages/offline-matcher/src/index.ts';
import type { HmmOptions } from '../../packages/offline-matcher/src/index.ts';
import { projectFix } from '../../apps/mobile/src/matching/project-fix.ts';
import { readPhoneRecording } from './phone-recording.ts';
import { sha256 } from '../artifact.ts';
export async function matchPhoneOffline(
  graph: GraphPackage,
  lines: AsyncIterable<string>,
  settings: Partial<HmmOptions> = {},
  relinkGraph = false,
  inspectChunkIds: readonly number[] = [],
  coveragePolicy?: ReviewedPathCoverage,
) {
  const recording = await readPhoneRecording(lines, settings.maxObservations ?? 10000);
  const graphFingerprint = sha256(canonicalJson(graph));
  if (graphFingerprint !== recording.header.graphFingerprint && !relinkGraph)
    throw new Error('Recording graph mismatch; use explicit relink experiment flag');
  const fixes: Fix[] = [],
    rawEventSequences: number[] = [],
    timestampRejectedSequences: number[] = [];
  // Full-walk offline matching uses all delivered location fixes, not the live 512/event callback cap.
  // Preserve safety time gates. Do not break physical continuity solely on JS owner recreation.
  let lastTimestamp = -Infinity;
  for (const row of recording.events) {
    const timestamp = row.event.timestamp;
    if (
      timestamp === null ||
      timestamp < recording.header.startedAtMs ||
      timestamp <= lastTimestamp ||
      timestamp > row.receivedAtMs + 5000
    ) {
      timestampRejectedSequences.push(row.sequence);
      continue;
    }
    lastTimestamp = timestamp;
    fixes.push(
      projectFix({
        timestamp,
        latitude: row.event.coords.latitude ?? NaN,
        longitude: row.event.coords.longitude ?? NaN,
        accuracy: row.event.coords.accuracy,
        mocked: row.event.mocked,
      }),
    );
    rawEventSequences.push(row.sequence);
  }
  const result = matchOffline(graph, fixes, settings, inspectChunkIds, coveragePolicy);
  return {
    result,
    source: {
      kind: 'consented-adult-phone-offline-experiment',
      algorithm: OFFLINE_HMM_VERSION,
      recordedMatcher: recording.header.matcherProfile,
      recordedBuild: recording.header.buildRevision,
      recordedGraphFingerprint: recording.header.graphFingerprint,
      graphFingerprint,
      graphRelinked: recording.header.graphFingerprint !== graphFingerprint,
      rawEvents: recording.events.length,
      matchingObservations: fixes.length,
      timestampRejectedSequences,
      rawEventSequences,
      owners: new Set(recording.events.map((row) => row.owner)).size,
      contextPolicy:
        'Offline raw observation sequence can survive JS-owner changes; physical gaps/invalid samples still split',
      pilotGatePassed: false,
    },
  };
}
