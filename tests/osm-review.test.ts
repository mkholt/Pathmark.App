import test from 'node:test';
import assert from 'node:assert/strict';
import { createOsmReview, roadEligible, toMetric, toWgs84 } from '../tools/import/osm-review.ts';
import { canonicalJson } from '../packages/graph-codec/src/index.ts';
import { boundaryError, boundaryFeature } from '../apps/review/src/boundary.ts';
import type { Point } from '../packages/graph-codec/src/types.ts';
const metadata = {
  url: 'synthetic fixture, not an OSM download',
  retrievedAt: '2026-10-18T00:00:00Z',
};
const nodes =
  '<node id="1" lon="9.386" lat="0.432"/><node id="2" lon="9.3862" lat="0.432"/><node id="3" lon="9.3864" lat="0.432"/><node id="4" lon="9.3862" lat="0.43206"/><node id="5" lon="9.3862" lat="0.4318"/>';
const way = (id: string, refs: string[], name: string, extra = '') =>
  '<way id="' +
  id +
  '">' +
  refs.map((ref) => '<nd ref="' + ref + '"/>').join('') +
  '<tag k="highway" v="residential"/><tag k="name" v="' +
  name +
  '"/>' +
  extra +
  '</way>';
const main = way('10', ['1', '2', '3'], 'Example Road');
const side = way('20', ['2', '4'], 'Example Road');
const context = way('30', ['2', '5'], 'Other street');
test('OSM adapter splits true shared-node junctions and keeps short terminal roads separate', () => {
  const { graph, review } = createOsmReview(
    '<osm>' + nodes + main + side + context + '</osm>',
    metadata,
  );
  const mainEdges = graph.edges.filter((e) => e.key.startsWith('osm-way:10/'));
  assert.equal(mainEdges.length, 2);
  const sideEdge = graph.edges.find((e) => e.key.startsWith('osm-way:20/'))!;
  assert.ok(sideEdge.lengthM < 15);
  assert.equal(sideEdge.endKind, 'dead-end');
  assert.equal(graph.chunks.filter((c) => c.edgeId === sideEdge.id).length, 1);
  assert.equal(graph.chunks.find((c) => c.edgeId === sideEdge.id)?.terminalAt, 'end');
  assert.ok(graph.edges.filter((e) => e.key.startsWith('osm-way:30/')).every((e) => !e.required));
  assert.equal(review.boundary, null);
  assert.equal(review.boundaryReview, 'pending');
  assert.equal(review.qa.publicationReady, false);
});
test('OSM import/feature IDs are deterministic when way input order changes', () => {
  const a = createOsmReview('<osm>' + nodes + main + side + context + '</osm>', metadata);
  const b = createOsmReview('<osm>' + nodes + context + side + main + '</osm>', metadata);
  // Provenance digest must change with bytes; derived topology and IDs must not.
  assert.equal(canonicalJson(a.graph.edges), canonicalJson(b.graph.edges));
  assert.equal(canonicalJson(a.graph.chunks), canonicalJson(b.graph.chunks));
  assert.deepEqual(
    a.review.chunks.features.map((f) => f.id),
    a.graph.chunks.map((c) => c.id),
  );
  assert.ok(a.review.chunks.features.every((f) => f.id === f.properties.chunkId));
});
test('Coordinate crossings without shared OSM node IDs are not connected', () => {
  const crossNodes = '<node id="6" lon="9.3862" lat="0.432"/>';
  const crossing = way('40', ['5', '6', '4'], 'Other street');
  const result = createOsmReview(
    '<osm>' + nodes + crossNodes + main + crossing + '</osm>',
    metadata,
  );
  assert.equal(result.graph.edges.filter((e) => e.key.startsWith('osm-way:10/')).length, 1);
  assert.equal(result.review.qa.components, 2);
});
test('Public walking policy respects foot overrides and does not equate car one-way with foot restriction', () => {
  assert.equal(roadEligible({ highway: 'residential', access: 'private' }), false);
  assert.equal(roadEligible({ highway: 'service', access: 'private', foot: 'yes' }), true);
  const result = createOsmReview(
    '<osm>' +
      nodes +
      way('10', ['1', '2', '3'], 'Example Road', '<tag k="oneway" v="yes"/>') +
      '</osm>',
    metadata,
  );
  assert.ok(result.graph.edges.every((e) => e.forwardAllowed && e.backwardAllowed));
});
test('Metric projection has metre scale and round-trips the synthetic reference', () => {
  const input: Point = [9.386339, 0.432076],
    metric = toMetric(input),
    roundtrip = toWgs84(metric);
  assert.ok(metric[0] > 500000 && metric[0] < 700000);
  assert.ok(metric[1] > 47000 && metric[1] < 49000);
  assert.ok(Math.abs(roundtrip[0] - input[0]) < 1e-7 && Math.abs(roundtrip[1] - input[1]) < 1e-7);
});
test('Malformed/entity XML and missing selected nodes are rejected', () => {
  assert.throws(() => createOsmReview('<!DOCTYPE osm><osm/>', metadata));
  assert.throws(() =>
    createOsmReview(
      '<osm>' + nodes + way('10', ['1', 'missing'], 'Example Road') + '</osm>',
      metadata,
    ),
  );
});
test('Draft boundary validates nonempty simple polygons and closes exported rings', () => {
  const valid: [number, number][] = [
    [9.38, 0.43],
    [9.39, 0.43],
    [9.39, 0.44],
    [9.38, 0.44],
  ];
  assert.equal(boundaryError(valid), null);
  assert.deepEqual(boundaryFeature(valid).geometry.coordinates[0].at(-1), valid[0]);
  assert.notEqual(boundaryError([]), null);
  assert.notEqual(boundaryError([...valid, valid[0]]), null);
  assert.notEqual(
    boundaryError([
      [9.38, 0.43],
      [9.39, 0.44],
      [9.38, 0.44],
      [9.39, 0.43],
    ]),
    null,
  );
});

test('OSM boundary import clips named roads while leaving unrelated interior roads context-only', () => {
  const boundary = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [9.3861, 0.4317],
          [9.3863, 0.4317],
          [9.3863, 0.4321],
          [9.3861, 0.4321],
          [9.3861, 0.4317],
        ],
      ],
    },
  };
  const { graph, review } = createOsmReview(
    '<osm>' + nodes + main + side + context + '</osm>',
    metadata,
    'Example Road',
    boundary,
  );
  assert.ok(review.boundary !== null);
  assert.ok(review.clipping && review.clipping.excludedCandidateLengthM > 0);
  assert.ok(review.clipping!.includedCandidateLengthM < review.clipping!.originalCandidateLengthM);
  assert.deepEqual(review.clipping!.partlyIncludedOsmWayIds, ['10']);
  assert.ok(graph.edges.filter((e) => e.key.startsWith('osm-way:30/')).every((e) => !e.required));
  assert.equal(review.boundaryReview, 'pending');
  assert.equal(review.accessReview, 'pending');
  assert.match(review.boundarySha256!, /^[a-f0-9]{64}$/);
});

test('explicit required selection rejects footways while retaining them as connected matching context', () => {
  const pedestrian =
    '<way id="40"><nd ref="2"/><nd ref="5"/><tag k="highway" v="footway"/><tag k="name" v="Side Road"/></way>';
  const xml = '<osm>' + nodes + main + side + pedestrian + '</osm>';
  const { graph } = createOsmReview(xml, metadata, 'Roadway test', undefined, {
    requiredWayIds: ['10', '20'],
    roadwayOnly: true,
  });
  assert.ok(graph.edges.some((edge) => edge.key.startsWith('osm-way:40/')));
  assert.ok(
    graph.edges
      .filter((edge) => edge.key.startsWith('osm-way:40/'))
      .every((edge) => !edge.required),
  );
  assert.ok(
    graph.chunks
      .filter((chunk) => graph.edges[chunk.edgeId - 1].key.startsWith('osm-way:40/'))
      .every((chunk) => !chunk.required),
  );
  assert.throws(
    () =>
      createOsmReview(xml, metadata, 'Roadway test', undefined, {
        requiredWayIds: ['10', '40'],
        roadwayOnly: true,
      }),
    /non-roadway/,
  );
  assert.throws(
    () =>
      createOsmReview(xml, metadata, 'Roadway test', undefined, {
        requiredWayIds: ['10', '10'],
        roadwayOnly: true,
      }),
    /duplicate/,
  );
});

test('explicitly foot-permitted cycleway supplies real node connectivity but never required roadway coverage', () => {
  const connection =
    '<way id="40"><nd ref="4"/><nd ref="5"/><tag k="highway" v="cycleway"/><tag k="foot" v="yes"/><tag k="name" v="Example Road"/></way>';
  const xml = '<osm>' + nodes + main + side + connection + '</osm>';
  const { graph } = createOsmReview(xml, metadata, 'Example Road', undefined, {
    requiredWayIds: ['10', '20'],
    roadwayOnly: true,
  });
  const path = graph.edges.filter((edge) => edge.key.startsWith('osm-way:40/'));
  assert.equal(path.length, 1);
  assert.equal(path[0].required, false);
  const road = graph.edges.find((edge) => edge.key.startsWith('osm-way:20/'))!;
  assert.equal(road.to, path[0].from);
  assert.equal(road.endKind, 'junction');
  assert.ok(
    graph.chunks.filter((chunk) => chunk.edgeId === path[0].id).every((chunk) => !chunk.required),
  );
  const defaultSelection = createOsmReview(xml, metadata);
  assert.ok(!defaultSelection.review.selectedOsmWayIds.includes('40'));
  assert.throws(
    () =>
      createOsmReview(xml, metadata, 'Roadways', undefined, {
        requiredWayIds: ['10', '40'],
        roadwayOnly: true,
      }),
    /non-roadway/,
  );
  for (const foot of ['yes', 'designated', 'permissive'])
    assert.equal(roadEligible({ highway: 'cycleway', foot }), true);
  for (const foot of [undefined, 'no', 'private', 'unknown'])
    assert.equal(roadEligible({ highway: 'cycleway', ...(foot ? { foot } : {}) }), false);
});
