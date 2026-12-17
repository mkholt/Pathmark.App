import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepareAdultGpx } from '../tools/replay/gpx.ts';
import { buildGraph } from '../packages/graph-codec/src/index.ts';
import type { MatcherBundle } from '../packages/graph-codec/src/matcher-bundle.ts';
const demo = (
  JSON.parse(
    readFileSync(new URL('../tests/fixtures/maps/synthetic-matcher.json', import.meta.url), 'utf8'),
  ) as MatcherBundle
).graph;
const graph = buildGraph({
  ...demo,
  metricSrid: 32632,
  boundaryReview: 'pending',
  source: { ...demo.source, kind: 'osm', license: 'ODbL-1.0' },
});
const point = (second: number) =>
  `<trkpt lat="0.0905" lon="9.0005"><time>2026-11-01T10:00:${String(second).padStart(2, '0')}Z</time><extensions><identity>private-author</identity></extensions></trkpt>`;
test('synthetic GPX parser preserves explicit segment breaks and strips author/extensions', () => {
  const data = prepareAdultGpx(
    `<gpx><metadata><name>private-name</name></metadata><trk><name>private-track</name><trkseg>${point(0)}${point(2)}</trkseg><trkseg>${point(1)}${point(3)}</trkseg></trk></gpx>`,
    graph,
    10,
  );
  assert.equal(data.segments.length, 2);
  assert.equal(data.segments[0].length, 2);
  assert.equal(data.assumedAccuracyM, 10);
  assert.ok(!JSON.stringify(data).includes('private-'));
  assert.equal(data.groundTruth, 'not-established-review-actual-route-independently');
});
test('GPX rejects entities, missing/out-of-order timestamps and unmeasured accuracy claims', () => {
  for (const xml of [
    '<!DOCTYPE gpx><gpx/>',
    '<gpx/>',
    `<gpx><trk><trkseg>${point(2)}${point(1)}</trkseg></trk></gpx>`,
    '<gpx><trk><trkseg><trkpt lat="91" lon="0"><time>2026-11-01T10:00:00Z</time></trkpt></trkseg></trk></gpx>',
  ])
    assert.throws(() => prepareAdultGpx(xml, graph, 10));
  assert.throws(() =>
    prepareAdultGpx(`<gpx><trk><trkseg>${point(0)}</trkseg></trk></gpx>`, graph, NaN),
  );
});
