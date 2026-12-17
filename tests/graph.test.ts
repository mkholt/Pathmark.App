import { projectCandidates } from '../packages/graph-codec/src/geometry.ts';
import type { Point } from '../packages/graph-codec/src/types.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildGraph,
  canonicalJson,
  decodeGraph,
  previewFeatures,
  qaReport,
} from '../packages/graph-codec/src/index.ts';
import { sha256 } from '../tools/artifact.ts';
import type { ImportInput } from '../packages/graph-codec/src/types.ts';
const input = (): ImportInput =>
  JSON.parse(
    readFileSync(new URL('./fixtures/synthetic.graph-input.json', import.meta.url), 'utf8'),
  );
test('deterministic edge/chunk IDs and hashes are independent of input order', () => {
  const a = buildGraph(input()),
    b = input();
  b.edges.reverse();
  assert.equal(canonicalJson(a), canonicalJson(buildGraph(b)));
  assert.equal(sha256(canonicalJson(a)), sha256(canonicalJson(buildGraph(b))));
  assert.deepEqual(decodeGraph(canonicalJson(a)), a);
  assert.deepEqual(
    a.chunks.map((c) => c.id),
    a.chunks.map((_, i) => i + 1),
  );
});
test('adaptive 15 m chunks preserve short dead end and exclude context', () => {
  const graph = buildGraph(input()),
    side = graph.edges.find((e) => e.key === 'side')!;
  const chunks = graph.chunks.filter((c) => c.edgeId === side.id);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].endM, 8);
  assert.equal(chunks[0].terminalAt, 'end');
  assert.equal(graph.chunks.filter((c) => c.required).length, 17);
  assert.equal(qaReport(graph).requiredLengthM, 248);
  assert.equal(qaReport(graph).worstLengthErrorM, 0);
  assert.equal(qaReport(graph).components, 2);
  assert.equal(qaReport(graph).publicationReady, false);
});
test('metric preview IDs survive serialization (not a native/MVT assertion)', () => {
  const graph = buildGraph(input()),
    preview = JSON.parse(JSON.stringify(previewFeatures(graph))) as ReturnType<
      typeof previewFeatures
    >;
  assert.equal(preview.metricSrid, 25832);
  assert.deepEqual(
    preview.features.map((f) => f.id),
    graph.chunks.map((c) => c.id),
  );
  for (const f of preview.features) assert.equal(f.id, f.properties.chunk_id);
});
test('bent lines are sliced with interior vertices, not simplified tile geometry', () => {
  const i = input();
  i.edges = [
    {
      ...i.edges[0],
      geometry: [
        [0, 0],
        [10, 0],
        [10, 10],
      ],
      from: 'x',
      to: 'y',
      endKind: 'boundary',
    },
  ];
  const graph = buildGraph(i),
    features = previewFeatures(graph).features;
  assert.deepEqual(features[0].geometry.coordinates, [
    [0, 0],
    [10, 0],
    [10, 5],
  ]);
  assert.deepEqual(features[1].geometry.coordinates, [
    [10, 5],
    [10, 10],
  ]);
});
test('chunk length sums and no gaps for fixed-seed range of edge lengths', () => {
  let seed = 42;
  for (let n = 0; n < 500; n++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const len = 0.01 + (seed / 2 ** 32) * 500,
      i = input();
    i.edges = [
      {
        ...i.edges[0],
        geometry: [
          [0, 0],
          [len, 0],
        ],
        endKind: 'boundary',
      },
    ];
    const g = buildGraph(i);
    let cursor = 0;
    for (const c of g.chunks) {
      assert.equal(c.startM, cursor);
      assert.ok(c.endM > c.startM);
      assert.ok(c.endM - c.startM <= 15.001);
      cursor = c.endM;
    }
    assert.ok(Math.abs(cursor - len) < 1e-8);
  }
});
test('one millimetre tolerance prevents floating-point sliver tails', () => {
  const i = input();
  i.edges = [
    {
      ...i.edges[0],
      geometry: [
        [0, 0],
        [30.0005, 0],
      ],
      endKind: 'boundary',
    },
  ];
  const g = buildGraph(i);
  assert.equal(g.chunks.length, 2);
  assert.equal(g.chunks[1].endM, 30.0005);
});
test('invalid inputs and tampered derived package fields are rejected', () => {
  for (const mutate of [
    (i: ImportInput) => {
      i.metricSrid = 3857 as unknown as ImportInput['metricSrid'];
    },
    (i: ImportInput) => {
      i.edges[1].key = i.edges[0].key;
    },
    (i: ImportInput) => {
      i.edges[0].geometry[1] = i.edges[0].geometry[0];
    },
    (i: ImportInput) => {
      i.edges[0].geometry[0] = [NaN, 0];
    },
    (i: ImportInput) => {
      i.edges[2].geometry[0] = [0, 0];
    },
    (i: ImportInput) => {
      i.edges[0].endKind = 'dead-end';
    },
    (i: ImportInput) => {
      i.source.attribution = '';
    },
    (i: ImportInput) => {
      i.edges[0].forwardAllowed = false;
      i.edges[0].backwardAllowed = false;
    },
  ]) {
    const i = input();
    mutate(i);
    assert.throws(() => buildGraph(i));
  }
  const g = buildGraph(input());
  g.chunks[0].id = 99;
  assert.throws(() => decodeGraph(JSON.stringify(g)));
});

test('polyline endpoint candidates that are not local minima do not manufacture bend ambiguity', () => {
  const points: Point[] = [
    [0, 0],
    [30, 0],
    [60, 5],
    [90, 5],
  ];
  const candidates = projectCandidates(points, [45, 2.5]);
  assert.equal(candidates.length, 1);
  assert.ok(candidates[0].distanceM < 1e-8);
  const arms = projectCandidates(
    [
      [0, 0],
      [30, 0],
      [30, 10],
      [0, 10],
    ],
    [5, 5],
  );
  assert.equal(arms.filter((candidate) => Math.abs(candidate.distanceM - 5) < 1e-8).length, 2);
});
