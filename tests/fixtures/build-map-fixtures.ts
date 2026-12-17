import { format, resolveConfig } from 'prettier';
import { fileURLToPath } from 'node:url';
import { readFile, writeFile } from 'node:fs/promises';
import { buildGraph, canonicalJson, qaReport } from '../../packages/graph-codec/src/index.ts';
import { sliceLine } from '../../packages/graph-codec/src/geometry.ts';
import { metricProjection } from '../../packages/graph-codec/src/projection.ts';
import { sha256Text } from '../../packages/graph-codec/src/sha256.ts';
import type { ImportInput, Point } from '../../packages/graph-codec/src/types.ts';
import { makeMapPacket } from '../../packages/maps/src/index.ts';
import type { RoadwayOverlay } from '../../packages/maps/src/overlay.ts';
import type { ReviewedPathCoverage } from '../../packages/offline-matcher/src/coverage-relevance.ts';

// Invented metre offsets, anchored offshore for display only. Not walkable roads.
const point = (x: number, y: number): Point => [500000 + x, 10000 + y];
const edge = (key: string, from: string, to: string, geometry: Point[], required: boolean) => ({
  key,
  from,
  to,
  geometry,
  required,
  forwardAllowed: true,
  backwardAllowed: true,
  startKind: 'junction' as const,
  endKind: 'junction' as const,
});
const edges: ImportInput['edges'] = [
  edge('adjacent-path', 'p', 'q', [point(0, 8), point(150, 8)], false),
  edge('crossing', 'q', 'b', [point(150, 8), point(150, 0)], false),
  edge('main-road', 'a', 'b', [point(0, 0), point(150, 0)], true),
  {
    ...edge('side-road', 'b', 'c', [point(150, 0), point(150, -60), point(170, -120)], true),
    endKind: 'dead-end',
  },
  edge('parallel-road', 'd', 'e', [point(0, 30), point(150, 30)], true),
];
const reviewedOn = '2000-01-01';
const retrievedAt = `${reviewedOn}T00:00:00.000Z`;
const provenance = {
  attribution: 'Pathmark synthetic test geometry',
  license: 'CC0-1.0',
  sha256: sha256Text(canonicalJson(edges)),
};
const graph = buildGraph({
  schemaVersion: 1,
  metricSrid: 25832,
  source: { kind: 'synthetic', timestamp: retrievedAt, ...provenance },
  boundaryReview: 'synthetic',
  edges,
});
const projection = metricProjection(graph.metricSrid);
const display = (p: Point) => projection.inverse([...p]);
const boundary = {
  type: 'Feature' as const,
  properties: { reviewStatus: 'draft' },
  geometry: {
    type: 'Polygon' as const,
    coordinates: [
      [point(-20, -140), point(190, -140), point(190, 50), point(-20, 50), point(-20, -140)].map(
        display,
      ),
    ],
  },
};
const graphFingerprint = sha256Text(canonicalJson(graph));
const boundarySha256 = sha256Text(canonicalJson(boundary));
const required = graph.chunks.filter((chunk) => chunk.required);
const name = 'Synthetic test area';
const pieces: RoadwayOverlay['pieces']['features'] = required.map((chunk) => {
  const e = graph.edges[chunk.edgeId - 1];
  return {
    type: 'Feature',
    id: chunk.id,
    properties: {
      chunkId: chunk.id,
      edgeId: e.id,
      osmWayId: `synthetic-${e.key}`,
      roadName:
        e.key === 'main-road' ? 'Main Road' : e.key === 'side-road' ? 'Side Road' : 'Parallel Road',
      lengthM: chunk.endM - chunk.startM,
      terminalAt: chunk.terminalAt,
    },
    geometry: {
      type: 'LineString',
      coordinates: sliceLine(e.geometry, chunk.startM, chunk.endM).map(display),
    },
  };
});
const points = pieces.flatMap((feature) => feature.geometry.coordinates);
const policy: ReviewedPathCoverage = {
  schemaVersion: 1,
  policyId: 'synthetic-demo-path-v1',
  graphFingerprint,
  reviewedOn,
  authority: 'user-reviewed-adjacent-path-roadway-relevance',
  associations: [
    {
      id: 'demo-path-to-main',
      pathEdgeKey: 'adjacent-path',
      roadwayEdgeKey: 'main-road',
      anchors: [
        { pathOffsetM: 0, roadwayOffsetM: 0 },
        { pathOffsetM: 150, roadwayOffsetM: 150 },
      ],
      basis: 'Invented path-to-road correspondence for demonstration only.',
    },
  ],
};
const packet = makeMapPacket(
  'synthetic-test-map-v1',
  name,
  {
    schemaVersion: 1,
    status: 'reviewed-local-matcher-not-published',
    graphFingerprint,
    boundarySha256,
    reviewedOn,
    requiredChunkIds: required.map((chunk) => chunk.id),
    graph,
  },
  policy,
  {
    schemaVersion: 1,
    status: 'reviewed-geometry-not-published',
    name,
    reviewedOn,
    source: { ...provenance, retrievedAt },
    graphFingerprint,
    boundarySha256,
    requiredChunkCount: required.length,
    requiredLengthM: qaReport(graph).requiredLengthM,
    bounds: [
      Math.min(...points.map((p) => p[0])),
      Math.min(...points.map((p) => p[1])),
      Math.max(...points.map((p) => p[0])),
      Math.max(...points.map((p) => p[1])),
    ],
    pieces: { type: 'FeatureCollection', features: pieces },
    boundary: { type: 'FeatureCollection', features: [boundary] },
  },
);
for (const [asset, value] of Object.entries({
  'synthetic-matcher': packet.matcher,
  'synthetic-overlay': packet.overlay,
  'synthetic-path-policy': packet.policy,
})) {
  const path = new URL(`./maps/${asset}.json`, import.meta.url);
  const filepath = fileURLToPath(path);
  const text = await format(JSON.stringify(value), {
    ...(await resolveConfig(filepath)),
    filepath,
  });
  if (process.argv.includes('--check')) {
    if ((await readFile(path, 'utf8')) !== text)
      throw new Error(`Stale generated test fixture: ${asset}`);
  } else await writeFile(path, text);
}
