import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { canonicalJson } from '../../packages/graph-codec/src/index.ts';
import { validateRoadwayOverlay } from '../../packages/maps/src/overlay.ts';
import type { ReviewPackage } from './osm-review.ts';
const [input, planPath, out, ...extra] = process.argv.slice(2);
if (!input || !planPath || !out || extra.length) {
  console.error(
    'Usage: node tools/import/export-mobile-overlay.ts <review-package> <pilot-plan> <new-output.json>',
  );
  process.exitCode = 2;
} else
  try {
    const review = JSON.parse(await readFile(input, 'utf8')) as ReviewPackage;
    const plan = JSON.parse(await readFile(planPath, 'utf8')) as {
      pilot: {
        boundaryReview: string;
        accessReview: string;
        roadReview: { graphFingerprint: string; boundarySha256: string; reviewedOn: string };
        selectedOsmWayIds: string[];
      };
    };
    const approval = plan.pilot.roadReview;
    if (
      plan.pilot.boundaryReview !== 'approved' ||
      plan.pilot.accessReview !== 'approved-by-user' ||
      review.graphFingerprint !== approval.graphFingerprint ||
      review.boundarySha256 !== approval.boundarySha256 ||
      !review.boundary ||
      !review.clipping
    )
      throw Error('Reviewed graph/boundary approval does not match this package');
    if (
      createHash('sha256').update(canonicalJson(review.boundary)).digest('hex') !==
      approval.boundarySha256
    )
      throw Error('Boundary hash mismatch');
    if (
      canonicalJson([...review.selectedOsmWayIds].sort()) !==
      canonicalJson([...plan.pilot.selectedOsmWayIds].sort())
    )
      throw Error('Reviewed road selection mismatch');
    const pieces = review.chunks.features
      .filter((f) => f.properties.required)
      .map((f) => ({
        type: 'Feature' as const,
        id: f.id,
        properties: {
          chunkId: f.id,
          edgeId: f.properties.edgeId,
          osmWayId: f.properties.osmWayId,
          lengthM: f.properties.lengthM,
          terminalAt: f.properties.terminalAt,
        },
        geometry: {
          type: 'LineString' as const,
          coordinates: f.geometry.coordinates.map((p) => [p[0], p[1]]),
        },
      }));
    const points = pieces.flatMap((f) => f.geometry.coordinates);
    const bounds = [
      Math.min(...points.map((p) => p[0])),
      Math.min(...points.map((p) => p[1])),
      Math.max(...points.map((p) => p[0])),
      Math.max(...points.map((p) => p[1])),
    ];
    const overlay = validateRoadwayOverlay({
      schemaVersion: 1,
      status: 'reviewed-geometry-not-published',
      name: review.targetName,
      reviewedOn: approval.reviewedOn,
      source: {
        attribution: review.source.attribution,
        license: review.source.license,
        sha256: review.source.sha256,
        retrievedAt: review.source.retrievedAt,
      },
      graphFingerprint: review.graphFingerprint,
      boundarySha256: review.boundarySha256,
      requiredChunkCount: review.qa.requiredChunkCount,
      requiredLengthM: review.qa.requiredLengthM,
      bounds,
      pieces: { type: 'FeatureCollection', features: pieces },
      boundary: { type: 'FeatureCollection', features: [review.boundary] },
    });
    await writeFile(out, JSON.stringify(overlay, null, 2) + '\n', { flag: 'wx' });
    console.log(
      JSON.stringify({
        output: out,
        pieces: overlay.requiredChunkCount,
        requiredLengthM: overlay.requiredLengthM,
        graphFingerprint: overlay.graphFingerprint,
      }),
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Overlay export failed');
    process.exitCode = 1;
  }
