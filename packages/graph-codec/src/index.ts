import { isMetricSrid } from './projection.ts';
import { distance, length, sliceLine } from './geometry.ts';
import type { GraphPackage, ImportInput, Point } from './types.ts';
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  return (
    '{' +
    Object.keys(value)
      .sort()
      .map((k) => JSON.stringify(k) + ':' + canonicalJson((value as Record<string, unknown>)[k]))
      .join(',') +
    '}'
  );
}
function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
export function buildGraph(input: ImportInput): GraphPackage {
  assert(input?.schemaVersion === 1, 'Unsupported input schema');
  assert(isMetricSrid(input.metricSrid), 'Use a supported metric CRS');
  assert(
    input.source && ['synthetic', 'osm'].includes(input.source.kind),
    'Source kind is required',
  );
  assert(/^[a-f0-9]{64}$/.test(input.source.sha256), 'Source SHA-256 is required');
  assert(Number.isFinite(Date.parse(input.source.timestamp)), 'Source timestamp is required');
  assert(
    input.source.license?.trim() && input.source.attribution?.trim(),
    'License and attribution are required',
  );
  assert(
    ['synthetic', 'pending', 'approved'].includes(input.boundaryReview),
    'Boundary review state is required',
  );
  assert(
    input.source.kind === 'synthetic'
      ? input.boundaryReview === 'synthetic'
      : input.boundaryReview !== 'synthetic',
    'Synthetic and real provenance must not be mixed',
  );
  assert(Array.isArray(input.edges) && input.edges.length > 0, 'Nonempty edge input is required');
  const keys = new Set<string>(),
    nodes = new Map<string, Point>();
  const kinds = new Set(['junction', 'dead-end', 'boundary', 'context']);
  const edges = [...input.edges]
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map((edge, index) => {
      assert(
        typeof edge.key === 'string' && edge.key.length > 0 && !keys.has(edge.key),
        'Unique edge provenance keys are required',
      );
      keys.add(edge.key);
      assert(
        typeof edge.from === 'string' &&
          edge.from.length > 0 &&
          typeof edge.to === 'string' &&
          edge.to.length > 0,
        'Node identity is required',
      );
      assert(
        typeof edge.required === 'boolean' &&
          typeof edge.forwardAllowed === 'boolean' &&
          typeof edge.backwardAllowed === 'boolean',
        'Eligibility and direction flags must be explicit',
      );
      assert(
        edge.forwardAllowed || edge.backwardAllowed,
        'An edge must be walkable in at least one direction',
      );
      assert(
        kinds.has(edge.startKind) && kinds.has(edge.endKind),
        'Endpoint kinds must be explicit',
      );
      assert(
        Array.isArray(edge.geometry) && edge.geometry.length >= 2,
        'Edge geometry must contain two points',
      );
      for (let i = 0; i < edge.geometry.length; i++) {
        const p = edge.geometry[i];
        assert(
          Array.isArray(p) && p.length === 2 && p.every(Number.isFinite),
          'Coordinates must be finite metric points',
        );
        assert(
          i === 0 || distance(edge.geometry[i - 1], p) > 0,
          'Remove duplicate consecutive vertices upstream',
        );
      }
      for (const [key, p] of [
        [edge.from, edge.geometry[0]],
        [edge.to, edge.geometry.at(-1)],
      ] as [string, Point][]) {
        assert(
          !nodes.has(key) || distance(nodes.get(key)!, p) <= 0.001,
          'Shared nodes have conflicting coordinates',
        );
        nodes.set(key, p);
      }
      const lengthM = length(edge.geometry);
      assert(Number.isFinite(lengthM) && lengthM > 0, 'Edge length must be finite and positive');
      // Construct explicitly: unknown input fields cannot leak into the package.
      return {
        id: index + 1,
        key: edge.key,
        from: edge.from,
        to: edge.to,
        geometry: edge.geometry.map((p) => [p[0], p[1]] as Point),
        required: edge.required,
        forwardAllowed: edge.forwardAllowed,
        backwardAllowed: edge.backwardAllowed,
        startKind: edge.startKind,
        endKind: edge.endKind,
        lengthM,
      };
    });
  const degree = new Map<string, number>();
  for (const edge of edges)
    for (const node of [edge.from, edge.to]) degree.set(node, (degree.get(node) ?? 0) + 1);
  for (const edge of edges) {
    assert(
      edge.startKind !== 'dead-end' || degree.get(edge.from) === 1,
      'Dead ends must be physical degree-one nodes, not junctions',
    );
    assert(
      edge.endKind !== 'dead-end' || degree.get(edge.to) === 1,
      'Dead ends must be physical degree-one nodes, not junctions',
    );
  }
  const chunks: GraphPackage['chunks'] = [];
  for (const edge of edges) {
    // Fold only a <=1 mm floating tail into the preceding piece.
    const count = Math.max(1, Math.ceil((edge.lengthM - 0.001) / 15));
    for (let i = 0; i < count; i++)
      chunks.push({
        id: chunks.length + 1,
        edgeId: edge.id,
        startM: i * 15,
        endM: i === count - 1 ? edge.lengthM : (i + 1) * 15,
        required: edge.required,
        terminalAt:
          edge.required &&
          count === 1 &&
          edge.startKind === 'dead-end' &&
          edge.endKind === 'dead-end'
            ? 'both'
            : edge.required && i === 0 && edge.startKind === 'dead-end'
              ? 'start'
              : edge.required && i === count - 1 && edge.endKind === 'dead-end'
                ? 'end'
                : null,
      });
  }
  return {
    schemaVersion: 1,
    generatorVersion: 'm0-normalized-edges-v1',
    metricSrid: input.metricSrid,
    source: {
      kind: input.source.kind,
      timestamp: input.source.timestamp,
      sha256: input.source.sha256,
      license: input.source.license,
      attribution: input.source.attribution,
    },
    boundaryReview: input.boundaryReview,
    chunkLengthM: 15,
    edges,
    chunks,
  };
}
export function decodeGraph(text: string): GraphPackage {
  const received = JSON.parse(text) as GraphPackage;
  const rebuilt = buildGraph(received);
  if (canonicalJson(received) !== canonicalJson(rebuilt))
    throw new Error('Package derived fields, dense IDs, or schema are invalid');
  return rebuilt;
}
export function previewFeatures(graph: GraphPackage) {
  return {
    type: 'FeatureCollection',
    name: 'metric-review-only',
    metricSrid: graph.metricSrid,
    features: graph.chunks.map((chunk) => ({
      type: 'Feature',
      id: chunk.id,
      properties: {
        chunk_id: chunk.id,
        edge_id: chunk.edgeId,
        required: chunk.required,
        terminal_at: chunk.terminalAt,
      },
      geometry: {
        type: 'LineString',
        coordinates: sliceLine(graph.edges[chunk.edgeId - 1].geometry, chunk.startM, chunk.endM),
      },
    })),
  };
}
export function qaReport(graph: GraphPackage) {
  let worstErrorM = 0;
  for (const edge of graph.edges) {
    const chunks = graph.chunks.filter((c) => c.edgeId === edge.id);
    worstErrorM = Math.max(
      worstErrorM,
      Math.abs(chunks.reduce((n, c) => n + c.endM - c.startM, 0) - edge.lengthM),
    );
  }
  const remaining = new Set(graph.edges.map((e) => e.from).concat(graph.edges.map((e) => e.to)));
  let components = 0;
  while (remaining.size) {
    components++;
    const queue = [remaining.values().next().value!];
    remaining.delete(queue[0]);
    for (let i = 0; i < queue.length; i++)
      for (const edge of graph.edges) {
        const next = edge.from === queue[i] ? edge.to : edge.to === queue[i] ? edge.from : null;
        if (next !== null && remaining.delete(next)) queue.push(next);
      }
  }
  return {
    edgeCount: graph.edges.length,
    chunkCount: graph.chunks.length,
    requiredChunkCount: graph.chunks.filter((c) => c.required).length,
    requiredLengthM: graph.edges.filter((e) => e.required).reduce((n, e) => n + e.lengthM, 0),
    worstLengthErrorM: worstErrorM,
    components,
    publicationReady: false,
    warning:
      'M0 normalized-edge adapter only; boundary, topology, eligibility and MVT require independent review.',
  };
}
