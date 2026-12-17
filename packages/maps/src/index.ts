import { metricProjection } from '../../graph-codec/src/projection.ts';
import { sliceLine } from '../../graph-codec/src/geometry.ts';
import { canonicalJson } from '../../graph-codec/src/index.ts';
import { sha256Text } from '../../graph-codec/src/sha256.ts';
import { validateMatcherBundle, type MatcherBundle } from '../../graph-codec/src/matcher-bundle.ts';
import { rollingIdentity } from '../../offline-matcher/src/rolling.ts';
import type { ReviewedPathCoverage } from '../../offline-matcher/src/coverage-relevance.ts';
import { validateRoadwayOverlay, type RoadwayOverlay } from './overlay.ts';
export { validateRoadwayOverlay } from './overlay.ts';
export type { RoadwayOverlay } from './overlay.ts';
export interface MapDescriptor {
  id: string;
  name: string;
  status: 'reviewed-roadway-map' | 'reviewed-pilot-not-production';
  reviewedOn: string;
  graphFingerprint: string;
  policyFingerprint: string;
  settingsFingerprint: string;
  metricSrid: number;
  requiredChunkCount: number;
  requiredLengthM: number;
}
export interface MapPacket {
  schemaVersion: 1;
  descriptor: MapDescriptor;
  matcher: MatcherBundle;
  policy: ReviewedPathCoverage;
  overlay: RoadwayOverlay;
}
export function makeMapPacket(
  id: string,
  name: string,
  matcher: MatcherBundle,
  policy: ReviewedPathCoverage,
  overlay: RoadwayOverlay,
): MapPacket {
  const identity = rollingIdentity(matcher.graph, policy);
  return validateMapPacket({
    schemaVersion: 1,
    descriptor: {
      id,
      name,
      status:
        matcher.graph.source.kind === 'synthetic'
          ? 'reviewed-pilot-not-production'
          : 'reviewed-roadway-map',
      reviewedOn: matcher.reviewedOn,
      graphFingerprint: identity.graphFingerprint,
      policyFingerprint: identity.policyFingerprint,
      settingsFingerprint: identity.settingsFingerprint,
      metricSrid: matcher.graph.metricSrid,
      requiredChunkCount: matcher.requiredChunkIds.length,
      requiredLengthM: matcher.graph.chunks
        .filter((c) => c.required)
        .reduce((n, c) => n + c.endM - c.startM, 0),
    },
    matcher,
    policy,
    overlay,
  });
}
export function validateMapPacket(value: unknown): MapPacket {
  if (!value || typeof value !== 'object') throw new Error('Missing map packet.');
  const p = value as MapPacket;
  if (p.schemaVersion !== 1 || !p.descriptor || !p.policy || !p.overlay || !p.matcher)
    throw new Error('Incomplete map packet.');
  if (JSON.stringify(value).length > 12_000_000)
    throw new Error('Map packet exceeds the download limit.');
  const matcher = validateMatcherBundle(p.matcher),
    overlay = validateRoadwayOverlay(p.overlay);
  if (
    matcher.graph.edges.length > 5000 ||
    matcher.graph.chunks.length > 10000 ||
    matcher.requiredChunkIds.length > 5000
  )
    throw new Error('Map is too large; choose a smaller area.');
  const identity = rollingIdentity(matcher.graph, p.policy);
  const d = p.descriptor;
  if (
    !Number.isFinite(d.requiredLengthM) ||
    d.requiredLengthM <= 0 ||
    !Number.isSafeInteger(d.requiredChunkCount) ||
    d.requiredChunkCount < 1 ||
    !/^[A-Za-z0-9_-]{1,100}$/.test(d.id) ||
    !d.name?.trim() ||
    d.name.length > 120 ||
    !['reviewed-roadway-map', 'reviewed-pilot-not-production'].includes(d.status) ||
    d.reviewedOn !== matcher.reviewedOn ||
    d.metricSrid !== matcher.graph.metricSrid ||
    identity.graphFingerprint !== matcher.graphFingerprint ||
    d.graphFingerprint !== identity.graphFingerprint ||
    d.policyFingerprint !== identity.policyFingerprint ||
    d.settingsFingerprint !== identity.settingsFingerprint ||
    d.requiredChunkCount !== matcher.requiredChunkIds.length ||
    Math.abs(d.requiredLengthM - overlay.requiredLengthM) > 0.01
  )
    throw new Error('Map identity or totals are inconsistent.');
  if (
    (matcher.graph.source.kind === 'synthetic' && d.status !== 'reviewed-pilot-not-production') ||
    overlay.source.license !== matcher.graph.source.license ||
    overlay.source.sha256 !== matcher.graph.source.sha256 ||
    overlay.graphFingerprint !== matcher.graphFingerprint ||
    overlay.boundarySha256 !== matcher.boundarySha256 ||
    sha256Text(canonicalJson(overlay.boundary.features[0])) !== matcher.boundarySha256
  )
    throw new Error('Map overlay boundary identity mismatch.');
  const ids = overlay.pieces.features.map((f) => f.properties.chunkId).sort((a, b) => a - b);
  if (canonicalJson(ids) !== canonicalJson(matcher.requiredChunkIds))
    throw new Error('Map overlay has different required IDs.');
  const projection = metricProjection(matcher.graph.metricSrid);
  for (const feature of overlay.pieces.features) {
    const chunk = matcher.graph.chunks[feature.properties.chunkId - 1],
      edge = chunk && matcher.graph.edges[chunk.edgeId - 1];
    if (
      !chunk ||
      !edge ||
      chunk.edgeId !== feature.properties.edgeId ||
      Math.abs(chunk.endM - chunk.startM - feature.properties.lengthM) > 0.01 ||
      chunk.terminalAt !== feature.properties.terminalAt
    )
      throw new Error('Overlay piece properties differ from the graph.');
    const expected = sliceLine(edge.geometry, chunk.startM, chunk.endM).map((point) =>
      projection.inverse([...point]),
    );
    if (
      expected.length !== feature.geometry.coordinates.length ||
      expected.some(
        (point, i) =>
          Math.abs(point[0] - feature.geometry.coordinates[i][0]) > 0.000001 ||
          Math.abs(point[1] - feature.geometry.coordinates[i][1]) > 0.000001,
      )
    )
      throw new Error('Overlay geometry does not represent its metric graph.');
  }
  const length = matcher.graph.chunks
    .filter((c) => c.required)
    .reduce((n, c) => n + c.endM - c.startM, 0);
  if (Math.abs(length - d.requiredLengthM) > 0.01)
    throw new Error('Map length does not match its graph.');
  return { schemaVersion: 1, descriptor: { ...d }, matcher, policy: p.policy, overlay };
}
export function packetDigest(packet: MapPacket): string {
  return sha256Text(canonicalJson(packet));
}
