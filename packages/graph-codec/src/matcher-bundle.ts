import { sha256Text } from './sha256.ts';
import { isMetricSrid } from './projection.ts';
import { canonicalJson, decodeGraph } from './index.ts';
import type { GraphPackage } from './types.ts';

/** Validated public map data, including metric graph fingerprint and stable required IDs. */
export interface MatcherBundle {
  schemaVersion: 1;
  status: 'reviewed-local-matcher-not-published';
  graphFingerprint: string;
  boundarySha256: string;
  reviewedOn: string;
  requiredChunkIds: number[];
  graph: GraphPackage;
}
export function validateMatcherBundle(value: unknown): MatcherBundle {
  if (!value || typeof value !== 'object') throw new Error('Missing matcher bundle');
  const data = value as MatcherBundle;
  if (
    data.schemaVersion !== 1 ||
    data.status !== 'reviewed-local-matcher-not-published' ||
    !/^[a-f0-9]{64}$/.test(data.graphFingerprint) ||
    !/^[a-f0-9]{64}$/.test(data.boundarySha256) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(data.reviewedOn) ||
    !Number.isFinite(Date.parse(data.reviewedOn))
  )
    throw new Error('Invalid matcher bundle identity');
  const graph = decodeGraph(JSON.stringify(data.graph));
  if (
    !isMetricSrid(graph.metricSrid) ||
    !(
      (graph.source.kind === 'osm' && graph.source.license === 'ODbL-1.0') ||
      (graph.source.kind === 'synthetic' && graph.source.license === 'CC0-1.0')
    )
  )
    throw new Error('Expected a reviewed OSM or synthetic test metric graph');
  if (sha256Text(canonicalJson(graph)) !== data.graphFingerprint)
    throw new Error('Matcher graph fingerprint does not match its geometry.');
  const requiredChunkIds = graph.chunks.filter((chunk) => chunk.required).map((chunk) => chunk.id);
  if (
    !requiredChunkIds.length ||
    canonicalJson(data.requiredChunkIds) !== canonicalJson(requiredChunkIds)
  )
    throw new Error('Required IDs must retain the graph-wide mapping');
  const result: MatcherBundle = {
    schemaVersion: 1,
    status: 'reviewed-local-matcher-not-published',
    graphFingerprint: data.graphFingerprint,
    boundarySha256: data.boundarySha256,
    reviewedOn: data.reviewedOn,
    requiredChunkIds,
    graph,
  };
  if (canonicalJson(data) !== canonicalJson(result))
    throw new Error('Unexpected matcher bundle fields');
  return result;
}
