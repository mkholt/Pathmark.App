import { Matcher } from '../../packages/matcher/src/index.ts';
import type { GraphPackage } from '../../packages/graph-codec/src/types.ts';
import { canonicalJson } from '../../packages/graph-codec/src/index.ts';
import { sha256 } from '../artifact.ts';
import { projectFix } from '../../apps/mobile/src/matching/project-fix.ts';
import { gpsEvent } from '../../apps/mobile/src/gps/model.ts';
import type { GpsEvent } from '../../apps/mobile/src/gps/model.ts';
interface Header {
  type: 'header';
  schemaVersion: 1;
  kind: string;
  walkId: string;
  graphFingerprint: string;
  startedAtMs: number;
  eventCount: number;
  batchCount: number;
  sealed: boolean;
  captureComplete?: boolean;
  matcherProfile: string;
  buildRevision: string;
}
interface EventLine {
  type: 'event';
  sequence: number;
  batchNumber: number;
  eventIndex: number;
  receivedAtMs: number;
  owner: string;
  event: GpsEvent;
}
/** Stream replay of raw phone callbacks. It is a simulation, not independent route ground truth. */
export async function replayPhoneEvents(graph: GraphPackage, lines: AsyncIterable<string>) {
  let header: Header | undefined,
    matcher: Matcher | undefined,
    owner = '',
    lastFix = 0,
    sequence = 0,
    batch = 0,
    index = -1,
    receivedAt = 0,
    processed = 0,
    rejectedTime = 0,
    footer = false;
  const reasons: Record<string, number> = {};
  for await (const text of lines) {
    if (!text.trim()) continue;
    if (text.length > 16384) throw new Error('Oversized GPS event record');
    const line = JSON.parse(text) as
      Header | EventLine | { type: 'footer'; eventCount: number; complete: boolean };
    if (!header) {
      if (
        line.type !== 'header' ||
        line.schemaVersion !== 1 ||
        line.kind !== 'consented-adult-phone-gps' ||
        !line.sealed ||
        line.graphFingerprint !== sha256(canonicalJson(graph)) ||
        !Number.isSafeInteger(line.startedAtMs) ||
        line.startedAtMs < 0 ||
        !Number.isSafeInteger(line.eventCount) ||
        line.eventCount < 0 ||
        !Number.isSafeInteger(line.batchCount) ||
        line.batchCount < 0 ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(line.walkId) ||
        !/^(?:[a-f0-9]{7,40}(?:-dirty)?|unversioned-local)$/.test(line.buildRevision) ||
        ![
          'm0-bounded-hypotheses-v3',
          'm0-greedy-local-minima-v2',
          'm0-bounded-roadway-v4',
          'm0-terminal-observation-v5',
          'm0-junction-observation-v6',
          'rolling-roadway-hmm-v1',
        ].includes(line.matcherProfile)
      )
        throw new Error('Invalid phone GPS header or graph mismatch');
      header = line;
      matcher = new Matcher(graph, {
        walkId: header.walkId,
        graphFingerprint: header.graphFingerprint,
      });
      continue;
    }
    if (footer) throw new Error('Data after GPS footer');
    if (line.type === 'footer') {
      if (!line.complete || line.eventCount !== sequence || header.eventCount !== sequence)
        throw new Error('Incomplete GPS file');
      footer = true;
      continue;
    }
    if (
      line.type !== 'event' ||
      line.sequence !== sequence + 1 ||
      !Number.isSafeInteger(line.batchNumber) ||
      line.batchNumber < 1 ||
      !Number.isSafeInteger(line.eventIndex) ||
      line.eventIndex < 0 ||
      !Number.isSafeInteger(line.receivedAtMs) ||
      !/^[A-Za-z0-9_-]{1,80}$/.test(line.owner)
    )
      throw new Error('Invalid GPS callback ordering');
    if (line.batchNumber !== batch) {
      if (line.batchNumber <= batch || line.eventIndex !== 0)
        throw new Error('Invalid GPS batch boundary');
      batch = line.batchNumber;
      index = -1;
      receivedAt = line.receivedAtMs;
      if (owner && owner !== line.owner)
        matcher = Matcher.restore(
          graph,
          { walkId: header.walkId, graphFingerprint: header.graphFingerprint },
          matcher!.checkpoint({ walkId: header.walkId, graphFingerprint: header.graphFingerprint }),
        );
      owner = line.owner;
    }
    if (line.eventIndex !== index + 1 || line.receivedAtMs !== receivedAt || line.owner !== owner)
      throw new Error('GPS batch metadata changed');
    index = line.eventIndex;
    sequence = line.sequence;
    if (canonicalJson(line.event) !== canonicalJson(gpsEvent(line.event)))
      throw new Error('Invalid or unrecognized raw GPS fields');
    // Mirrors the app's current batch cap/time gates. Retain all raw records in file.
    if (index >= 512) continue;
    const event = line.event,
      timestamp = event.timestamp;
    if (
      timestamp === null ||
      timestamp < header.startedAtMs ||
      timestamp <= lastFix ||
      timestamp > receivedAt + 5000
    ) {
      rejectedTime++;
      continue;
    }
    lastFix = timestamp;
    processed++;
    const result = matcher!.ingest(
      projectFix({
        timestamp,
        latitude: event.coords.latitude ?? NaN,
        longitude: event.coords.longitude ?? NaN,
        accuracy: event.coords.accuracy,
        mocked: event.mocked,
      }),
    );
    if (result.rejection) reasons[result.rejection] = (reasons[result.rejection] ?? 0) + 1;
  }
  if (!header || !matcher || !footer) throw new Error('Missing GPS footer; refuse partial replay');
  const result = matcher.stop();
  return {
    schemaVersion: 1,
    evidence: 'consented-phone-simulation-not-ground-truth',
    differentMatcherThanRecorded: header.matcherProfile === 'rolling-roadway-hmm-v1',
    recordedMatcher: header.matcherProfile,
    simulatedMatcher: 'm0-junction-observation-v6',
    recordedBuild: header.buildRevision,
    graphFingerprint: header.graphFingerprint,
    rawEvents: sequence,
    processedFixes: processed,
    timestampRejected: rejectedTime,
    confirmedChunkIds: result.confirmedChunkIds,
    confirmedLengthM: result.confirmedChunkIds.reduce((n, id) => {
      const c = graph.chunks[id - 1];
      return n + c.endM - c.startM;
    }, 0),
    rejections: reasons,
    limitations:
      'Missing outcomes/permission/storage conflicts and wall-clock changes cannot be reconstructed from coordinates alone',
    captureComplete: header.captureComplete ?? false,
    pilotGatePassed: false,
  };
}
