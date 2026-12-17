import { readFile, writeFile } from 'node:fs/promises';
import { canonicalJson, decodeGraph, qaReport } from '../../packages/graph-codec/src/index.ts';
import { validateMatcherBundle } from '../../packages/graph-codec/src/matcher-bundle.ts';
import { validateRoadwayOverlay } from '../../packages/maps/src/overlay.ts';
import type { ReviewPackage } from './osm-review.ts';
import { sha256 } from '../artifact.ts';

export interface MatcherApproval {
  pilot: {
    boundaryReview: string;
    accessReview: string;
    selectedOsmWayIds: string[];
    roadReview: { graphFingerprint: string; boundarySha256: string; reviewedOn: string };
  };
}
export function exportMatcherBundle(
  graphText: string,
  review: ReviewPackage,
  plan: MatcherApproval,
  overlayValue: unknown,
) {
  const graph = decodeGraph(graphText),
    overlay = validateRoadwayOverlay(overlayValue);
  const approval = plan.pilot.roadReview;
  const fingerprint = sha256(canonicalJson(graph));
  if (
    plan.pilot.boundaryReview !== 'approved' ||
    plan.pilot.accessReview !== 'approved-by-user' ||
    fingerprint !== approval.graphFingerprint ||
    fingerprint !== review.graphFingerprint ||
    fingerprint !== overlay.graphFingerprint ||
    !review.boundary ||
    !review.clipping ||
    sha256(canonicalJson(review.boundary)) !== approval.boundarySha256 ||
    review.boundarySha256 !== approval.boundarySha256 ||
    overlay.boundarySha256 !== approval.boundarySha256 ||
    sha256(canonicalJson(overlay.boundary.features[0])) !== approval.boundarySha256
  )
    throw new Error('Graph/boundary does not match approved review and bundled overlay');
  if (
    review.source.sha256 !== graph.source.sha256 ||
    overlay.source.sha256 !== graph.source.sha256 ||
    review.source.retrievedAt !== graph.source.timestamp ||
    overlay.source.retrievedAt !== graph.source.timestamp ||
    review.source.license !== graph.source.license ||
    review.source.attribution !== graph.source.attribution ||
    overlay.source.license !== graph.source.license ||
    overlay.source.attribution !== graph.source.attribution ||
    canonicalJson([...review.selectedOsmWayIds].sort()) !==
      canonicalJson([...plan.pilot.selectedOsmWayIds].sort())
  )
    throw new Error('Source provenance or reviewed road selection mismatch');
  const required = graph.chunks.filter((chunk) => chunk.required);
  const display = [...overlay.pieces.features].sort(
    (a, b) => a.properties.chunkId - b.properties.chunkId,
  );
  if (
    display.length !== required.length ||
    required.some((chunk, i) => {
      const piece = display[i];
      return (
        piece.id !== chunk.id ||
        piece.properties.edgeId !== chunk.edgeId ||
        piece.properties.terminalAt !== chunk.terminalAt ||
        Math.abs(piece.properties.lengthM - (chunk.endM - chunk.startM)) > 1e-8 ||
        !plan.pilot.selectedOsmWayIds.includes(piece.properties.osmWayId) ||
        graph.edges[chunk.edgeId - 1].key.split('/')[0] !== 'osm-way:' + piece.properties.osmWayId
      );
    })
  )
    throw new Error('Display and matcher required-piece mappings differ');
  const qa = qaReport(graph);
  if (
    review.qa.requiredChunkCount !== qa.requiredChunkCount ||
    Math.abs(review.qa.requiredLengthM - qa.requiredLengthM) > 1e-8
  )
    throw new Error('Review graph totals mismatch');
  return validateMatcherBundle({
    schemaVersion: 1,
    status: 'reviewed-local-matcher-not-published',
    graphFingerprint: fingerprint,
    boundarySha256: approval.boundarySha256,
    reviewedOn: approval.reviewedOn,
    requiredChunkIds: required.map((chunk) => chunk.id),
    graph,
  });
}
export async function writeMatcherBundle(
  output: string,
  bundle: ReturnType<typeof exportMatcherBundle>,
) {
  await writeFile(output, JSON.stringify(bundle, null, 2) + '\n', { flag: 'wx' });
}
export async function runMatcherExport(args: string[]) {
  const [graphPath, reviewPath, planPath, overlayPath, output, ...extra] = args;
  if (!graphPath || !reviewPath || !planPath || !overlayPath || !output || extra.length)
    throw new Error(
      'Usage: matcher:export <graph.json> <review-package.json> <pilot-plan.json> <overlay.json> <new-output.json>',
    );
  const bundle = exportMatcherBundle(
    await readFile(graphPath, 'utf8'),
    JSON.parse(await readFile(reviewPath, 'utf8')) as ReviewPackage,
    JSON.parse(await readFile(planPath, 'utf8')) as MatcherApproval,
    JSON.parse(await readFile(overlayPath, 'utf8')),
  );
  await writeMatcherBundle(output, bundle);
  console.log(
    JSON.stringify({
      output,
      graphFingerprint: bundle.graphFingerprint,
      requiredChunks: bundle.requiredChunkIds.length,
    }),
  );
}
