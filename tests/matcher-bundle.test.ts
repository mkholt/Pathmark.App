import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildGraph, canonicalJson, qaReport } from '../packages/graph-codec/src/index.ts';
import { validateMatcherBundle } from '../packages/graph-codec/src/matcher-bundle.ts';
import type { MatcherBundle } from '../packages/graph-codec/src/matcher-bundle.ts';
import { validateRoadwayOverlay } from '../packages/maps/src/overlay.ts';
import { decodeBoundary } from '../tools/import/boundary-clipping.ts';
import type { ReviewPackage } from '../tools/import/osm-review.ts';
import { exportMatcherBundle, writeMatcherBundle } from '../tools/import/export-mobile-matcher.ts';
import type { MatcherApproval } from '../tools/import/export-mobile-matcher.ts';
import { sha256 } from '../tools/artifact.ts';
const read = (name: string): unknown =>
  JSON.parse(readFileSync(new URL('../' + name, import.meta.url), 'utf8'));
function inputs() {
  const demo = validateMatcherBundle(read('tests/fixtures/maps/synthetic-matcher.json'));
  const display = validateRoadwayOverlay(read('tests/fixtures/maps/synthetic-overlay.json'));
  // Exercise the OSM approval exporter with invented geometry and way IDs, not a real extract.
  const source = { ...demo.graph.source, kind: 'osm' as const, license: 'ODbL-1.0' };
  const graph = buildGraph({
    ...demo.graph,
    source,
    boundaryReview: 'pending',
    edges: demo.graph.edges.map((edge) => ({
      ...edge,
      key: `osm-way:synthetic-${edge.key}/piece:0000`,
    })),
  });
  const graphFingerprint = sha256(canonicalJson(graph));
  const bundle = validateMatcherBundle({ ...demo, graph, graphFingerprint });
  const overlay = {
    ...display,
    graphFingerprint,
    source: { ...display.source, license: source.license },
  };
  const plan: MatcherApproval = {
    pilot: {
      boundaryReview: 'approved',
      accessReview: 'approved-by-user',
      selectedOsmWayIds: [...new Set(overlay.pieces.features.map((p) => p.properties.osmWayId))],
      roadReview: {
        graphFingerprint,
        boundarySha256: overlay.boundarySha256,
        reviewedOn: overlay.reviewedOn,
      },
    },
  };
  const qa = qaReport(bundle.graph);
  // Reconstruct the exporter inputs from versioned public map data, never ignored artifacts.
  const review: ReviewPackage = {
    schemaVersion: 1,
    status: 'draft-not-published',
    source: { kind: 'osm', ...overlay.source, url: 'https://example.invalid/public-osm-source' },
    metricSrid: 25832,
    targetName: overlay.name,
    selectedOsmWayIds: plan.pilot.selectedOsmWayIds,
    contextPolicy: 'whole-way matching context',
    boundary: decodeBoundary(overlay.boundary.features[0]),
    boundarySha256: overlay.boundarySha256,
    boundaryReview: 'pending',
    accessReview: 'pending',
    clipping: {
      policy: 'named-roads-strict-interior-v1',
      originalCandidateLengthM: qa.requiredLengthM,
      includedCandidateLengthM: qa.requiredLengthM,
      excludedCandidateLengthM: 0,
      boundaryCoincidentCandidateLengthM: 0,
      crossingNodeCount: 18,
      lengthConservationErrorM: 0,
      excludedOsmWayIds: [],
      partlyIncludedOsmWayIds: [],
    },
    warnings: [],
    roads: { type: 'FeatureCollection', features: [] },
    chunks: { type: 'FeatureCollection', features: [] },
    graphFingerprint: bundle.graphFingerprint,
    qa,
  };
  return { bundle, overlay, plan, review };
}
test('versioned matcher graph validates in a clean checkout and retains approved graph-wide IDs', () => {
  const { bundle, overlay, plan, review } = inputs();
  assert.equal(sha256(canonicalJson(bundle.graph)), plan.pilot.roadReview.graphFingerprint);
  assert.equal(sha256(canonicalJson(review.boundary)), bundle.boundarySha256);
  assert.ok(bundle.requiredChunkIds.at(-1)! > bundle.requiredChunkIds.length);
  assert.deepEqual(
    bundle.requiredChunkIds,
    overlay.pieces.features.map((piece) => piece.properties.chunkId).sort((a, b) => a - b),
  );
  assert.ok(Math.abs(qaReport(bundle.graph).requiredLengthM - overlay.requiredLengthM) < 1e-8);
  assert.deepEqual(
    exportMatcherBundle(JSON.stringify(bundle.graph), review, plan, overlay),
    bundle,
  );
  // Preserve the content-addressed graph, including its historical pending review field.
  assert.equal(bundle.graph.boundaryReview, 'pending');
  assert.equal(bundle.status, 'reviewed-local-matcher-not-published');
});
test('matcher bundle validator rejects renumbered IDs, derived geometry changes, wrong CRS and extra fields', () => {
  const { bundle } = inputs();
  for (const change of [
    (data: MatcherBundle) => {
      data.requiredChunkIds = data.requiredChunkIds.map((_, i) => i + 1);
    },
    (data: MatcherBundle) => {
      data.requiredChunkIds.reverse();
    },
    (data: MatcherBundle) => {
      data.graph.chunks[0].endM += 1;
    },
    (data: MatcherBundle) => {
      data.graph.edges[0].geometry[0] = [Infinity, 0];
    },
    (data: MatcherBundle) => {
      data.graph.metricSrid = 25833;
    },
    (data: MatcherBundle) => {
      data.graphFingerprint = 'invalid';
    },
    (data: MatcherBundle) => {
      data.graph.source.kind = 'synthetic';
    },
  ]) {
    const data = structuredClone(bundle);
    change(data);
    assert.throws(() => validateMatcherBundle(data));
  }
  assert.throws(() => validateMatcherBundle({ ...bundle, rawFixes: [] }));
  assert.throws(() => validateMatcherBundle(overlayOnly()));
  function overlayOnly() {
    return inputs().overlay;
  }
});
test('exporter rejects unapproved graphs, boundary/source/selection drift and overlay mapping corruption', () => {
  for (const change of [
    (data: ReturnType<typeof inputs>) => {
      data.plan.pilot.accessReview = 'pending';
    },
    (data: ReturnType<typeof inputs>) => {
      data.plan.pilot.boundaryReview = 'pending';
    },
    (data: ReturnType<typeof inputs>) => {
      data.plan.pilot.roadReview.graphFingerprint = 'b'.repeat(64);
    },
    (data: ReturnType<typeof inputs>) => {
      data.review.boundary!.geometry.coordinates[0][1][0] += 0.00001;
    },
    (data: ReturnType<typeof inputs>) => {
      data.review.source.sha256 = 'b'.repeat(64);
    },
    (data: ReturnType<typeof inputs>) => {
      data.review.source.retrievedAt = '2026-10-19T00:00:00Z';
    },
    (data: ReturnType<typeof inputs>) => {
      data.review.selectedOsmWayIds = [];
    },
    (data: ReturnType<typeof inputs>) => {
      data.review.qa.requiredLengthM += 1;
    },
    (data: ReturnType<typeof inputs>) => {
      data.overlay.pieces.features[0].properties.edgeId += 1;
    },
    (data: ReturnType<typeof inputs>) => {
      data.overlay.pieces.features[0].properties.osmWayId = 'unreviewed-way';
    },
    (data: ReturnType<typeof inputs>) => {
      data.overlay.source.sha256 = 'b'.repeat(64);
    },
    (data: ReturnType<typeof inputs>) => {
      data.bundle.graph.source.timestamp = '2026-10-19T00:00:00Z';
    },
  ]) {
    const data = inputs();
    change(data);
    assert.throws(() =>
      exportMatcherBundle(JSON.stringify(data.bundle.graph), data.review, data.plan, data.overlay),
    );
  }
});
test('matcher bundle export is deterministic and refuses to overwrite existing files', async () => {
  const { bundle } = inputs();
  const directory = await mkdtemp(path.join(tmpdir(), 'pathmark-matcher-bundle-'));
  const output = path.join(directory, 'bundle.json');
  try {
    await writeMatcherBundle(output, bundle);
    assert.equal(await readFile(output, 'utf8'), JSON.stringify(bundle, null, 2) + '\n');
    await assert.rejects(() => writeMatcherBundle(output, bundle), { code: 'EEXIST' });
    assert.equal(await readFile(output, 'utf8'), JSON.stringify(bundle, null, 2) + '\n');
  } finally {
    await unlink(output);
    await rmdir(directory);
  }
});
