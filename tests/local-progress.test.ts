import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildGraph } from '../packages/graph-codec/src/index.ts';
import type { ImportInput } from '../packages/graph-codec/src/types.ts';
import type { MatcherBundle } from '../packages/graph-codec/src/matcher-bundle.ts';
import { Matcher } from '../packages/matcher/src/index.ts';
import { emptyState } from '../apps/mobile/src/tracking-model.ts';
import {
  emptyMatchDiagnostics,
  validateMatchDiagnostics,
} from '../apps/mobile/src/matching/diagnostics.ts';
import { localProgress } from '../apps/mobile/src/matching/local-progress.ts';
function fixture() {
  const input = JSON.parse(
    readFileSync(new URL('./fixtures/synthetic.graph-input.json', import.meta.url), 'utf8'),
  ) as ImportInput;
  input.edges = [
    {
      ...input.edges[0],
      geometry: [
        [0, 0],
        [120, 0],
      ],
      from: 'a',
      to: 'b',
      startKind: 'boundary',
      endKind: 'boundary',
    },
  ];
  const bundle: MatcherBundle = {
    schemaVersion: 1,
    status: 'reviewed-local-matcher-not-published',
    reviewedOn: '2026-10-23',
    graphFingerprint: 'a'.repeat(64),
    boundarySha256: 'b'.repeat(64),
    requiredChunkIds: [1, 2, 3, 4, 5, 6, 7, 8],
    graph: buildGraph(input),
  };
  const state = {
    ...emptyState(1),
    phase: 'tracking' as const,
    sessionId: 'synthetic-walk',
    startedAtMs: 10000,
    lastFixAtMs: 20000,
  };
  const matcher = new Matcher(bundle.graph, {
    walkId: state.sessionId,
    graphFingerprint: bundle.graphFingerprint,
  });
  for (let n = 0; n < 3; n++)
    matcher.ingest({ x: n * 15, y: 0, accuracyM: 5, timestampMs: 10000 + n * 5000 });
  const snapshot = {
    revision: 1,
    state,
    checkpoint: matcher.checkpoint({
      walkId: state.sessionId,
      graphFingerprint: bundle.graphFingerprint,
    }),
    diagnostics: emptyMatchDiagnostics(),
  };
  return { bundle, snapshot };
}
test('diagnostic validator is bounded, strict and rejects raw fields or forged counters', () => {
  assert.deepEqual(validateMatchDiagnostics(emptyMatchDiagnostics()), emptyMatchDiagnostics());
  for (const value of [
    { ...emptyMatchDiagnostics(), latitude: 56 },
    { ...emptyMatchDiagnostics(), processedFixCount: -1 },
    { ...emptyMatchDiagnostics(), lastRejection: 'private-error' },
    {
      ...emptyMatchDiagnostics(),
      rejectionCounts: { ...emptyMatchDiagnostics().rejectionCounts, ambiguous: 1 },
    },
    {
      ...emptyMatchDiagnostics(),
      processedFixCount: 1,
      samplingGapCount: 1,
      longestSamplingGapMs: 1000,
    },
  ])
    assert.throws(() => validateMatchDiagnostics(value));
});
test('local read model excludes context/unknown/confirmed preview IDs and rejects missing/mismatched state', () => {
  const { bundle, snapshot } = fixture();
  const progress = localProgress(snapshot, bundle, [1, 2, 2, 999]);
  assert.deepEqual(progress.confirmedChunkIds, [1]);
  assert.deepEqual(progress.tentativeChunkIds, [2]);
  assert.equal(progress.confirmedLengthM, 15);
  assert.throws(() => localProgress({ ...snapshot, checkpoint: null }, bundle));
  assert.throws(() =>
    localProgress(
      { ...snapshot, checkpoint: { ...snapshot.checkpoint, graphFingerprint: 'b'.repeat(64) } },
      bundle,
    ),
  );
  const empty = localProgress(
    { revision: 0, state: emptyState(), checkpoint: null, diagnostics: null },
    bundle,
  );
  assert.equal(empty.confirmedLengthM, 0);
  assert.equal(empty.requiredLengthM, 120);
});
test('full GPS debug recording is gated by the admin debugging flow and per-walk consent', () => {
  const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const tracking = read('apps/mobile/src/tracking.ts');
  assert.match(tracking, /recordGps = false/);
  assert.match(tracking, /if \(recordGps\) \{[\s\S]*?\.begin\(state.sessionId, true,/);
  const menu = read('apps/mobile/app/debugging.tsx');
  assert.match(menu, /session\?\.isAdmin &&/);
  assert.match(menu, /params: \{ id: area.id, debug: 'gps' \}/);
  assert.match(read('apps/mobile/src/area-collection.ts'), /recordGps && !session.isAdmin/);
  const area = read('apps/mobile/app/areas/[id].tsx');
  assert.match(area, /debug === 'gps' && session\?\.isAdmin === true/);
  assert.match(area, /accessibilityRole="checkbox"/);
  assert.match(area, /gpsConsentScope === consentScope/);
  assert.match(area, /setGpsConsentScope\(undefined\);\s*try \{\s*await startArea/);
  assert.match(
    tracking,
    /\.append\(state.sessionId, locations[\s\S]*locations\s*\.slice\(0, 512\)/,
  );
  const exporting = read('apps/mobile/src/gps/export.ts');
  assert.match(exporting, /writeBytes/);
  assert.match(exporting, /pickDirectoryAsync/);
  assert.match(exporting, /temporary.delete\(\)/);
  assert.doesNotMatch(
    read('apps/mobile/src/gps/store.ts') + exporting,
    /fetch\(|console\.|JSON.stringify\(events\)/,
  );
});
