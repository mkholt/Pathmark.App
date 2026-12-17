import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildGraph, canonicalJson } from '../packages/graph-codec/src/index.ts';
import type { ImportInput } from '../packages/graph-codec/src/types.ts';
import { sha256 } from '../tools/artifact.ts';
import { replayPhoneEvents } from '../tools/replay/phone.ts';
const graph = buildGraph(
  JSON.parse(
    readFileSync(new URL('./fixtures/synthetic.graph-input.json', import.meta.url), 'utf8'),
  ) as ImportInput,
);
const header = {
  type: 'header',
  schemaVersion: 1,
  kind: 'consented-adult-phone-gps',
  walkId: 'synthetic-walk',
  graphFingerprint: sha256(canonicalJson(graph)),
  startedAtMs: 10000,
  eventCount: 3,
  batchCount: 2,
  sealed: true,
  matcherProfile: 'm0-bounded-hypotheses-v3',
  buildRevision: 'fbd0fcb-dirty',
};
const event = {
  timestamp: 10000,
  coords: {
    latitude: 0.432,
    longitude: 9.386,
    accuracy: 5,
    altitude: null,
    altitudeAccuracy: null,
    heading: null,
    speed: null,
  },
  mocked: false,
};
const events = [
  {
    type: 'event',
    sequence: 1,
    batchNumber: 1,
    eventIndex: 0,
    receivedAtMs: 12000,
    owner: 'one',
    event,
  },
  {
    type: 'event',
    sequence: 2,
    batchNumber: 1,
    eventIndex: 1,
    receivedAtMs: 12000,
    owner: 'one',
    event,
  },
  {
    type: 'event',
    sequence: 3,
    batchNumber: 2,
    eventIndex: 0,
    receivedAtMs: 14000,
    owner: 'two',
    event: { ...event, timestamp: 13000 },
  },
];
async function* lines(items: unknown[]) {
  for (const item of items) yield JSON.stringify(item);
}
test('phone JSONL replay streams ordered batches, retains duplicates/time gates and labels simulations', async () => {
  const result = await replayPhoneEvents(
    graph,
    lines([header, ...events, { type: 'footer', eventCount: 3, complete: true }]),
  );
  assert.equal(result.rawEvents, 3);
  assert.equal(result.processedFixes, 2);
  assert.equal(result.timestampRejected, 1);
  assert.equal(result.pilotGatePassed, false);
  assert.ok(!/latitude|longitude|coords/.test(JSON.stringify(result)));
});
test('phone JSONL replay rejects mismatched graph, truncated exports and reordered events', async () => {
  await assert.rejects(() =>
    replayPhoneEvents(graph, lines([{ ...header, graphFingerprint: 'b'.repeat(64) }])),
  );
  await assert.rejects(() => replayPhoneEvents(graph, lines([header, ...events])));
  await assert.rejects(() =>
    replayPhoneEvents(
      graph,
      lines([header, events[1], { type: 'footer', complete: true, eventCount: 1 }]),
    ),
  );
});
