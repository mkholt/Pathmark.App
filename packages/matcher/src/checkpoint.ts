import { canonicalJson } from '../../graph-codec/src/index.ts';
import type { GraphPackage, Interval } from '../../graph-codec/src/types.ts';

export interface WalkBinding {
  walkId: string;
  graphFingerprint: string;
}
/** Confirmed graph offsets only: never anchors, fixes, candidates or tentative routes. */
export interface MatcherCheckpoint extends WalkBinding {
  schemaVersion: 1;
  algorithmVersion: 'm0-greedy-v1';
  confirmedIntervals: Interval[];
  terminalArrivals: { edgeId: number; endpoint: 'start' | 'end' }[];
  confirmedChunkIds: number[];
  lastSeenTimestampMs: number | null;
  sealed: boolean;
}
export function validateWalkBinding(binding: WalkBinding): void {
  if (
    typeof binding.walkId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(binding.walkId) ||
    typeof binding.graphFingerprint !== 'string' ||
    !/^[a-f0-9]{64}$/.test(binding.graphFingerprint)
  )
    throw new Error('Invalid walk/graph binding');
}
export function confirmedChunkIds(
  graph: GraphPackage,
  intervals: readonly Interval[],
  arrivals: ReadonlySet<string>,
): number[] {
  const byEdge = new Map<number, Interval[]>();
  for (const interval of intervals) {
    const list = byEdge.get(interval.edgeId) ?? [];
    list.push(interval);
    byEdge.set(interval.edgeId, list);
  }
  return graph.chunks
    .filter((chunk) => {
      if (!chunk.required) return false;
      const traversed = (byEdge.get(chunk.edgeId) ?? []).reduce(
        (n, interval) =>
          n +
          Math.max(
            0,
            Math.min(interval.endM, chunk.endM) - Math.max(interval.startM, chunk.startM),
          ),
        0,
      );
      const terminal =
        chunk.terminalAt === null ||
        (chunk.terminalAt === 'both'
          ? arrivals.has(chunk.edgeId + ':start') && arrivals.has(chunk.edgeId + ':end')
          : arrivals.has(chunk.edgeId + ':' + chunk.terminalAt));
      return traversed + 1e-8 >= 0.9 * (chunk.endM - chunk.startM) && terminal;
    })
    .map((chunk) => chunk.id);
}
export function validateMatcherCheckpoint(
  graph: GraphPackage,
  binding: WalkBinding,
  value: unknown,
): MatcherCheckpoint {
  validateWalkBinding(binding);
  if (!value || typeof value !== 'object') throw new Error('Missing matcher checkpoint');
  const data = value as MatcherCheckpoint;
  if (
    data.schemaVersion !== 1 ||
    data.algorithmVersion !== 'm0-greedy-v1' ||
    data.walkId !== binding.walkId ||
    data.graphFingerprint !== binding.graphFingerprint ||
    typeof data.sealed !== 'boolean' ||
    (data.lastSeenTimestampMs !== null &&
      (!Number.isFinite(data.lastSeenTimestampMs) || data.lastSeenTimestampMs < 0)) ||
    !Array.isArray(data.confirmedIntervals) ||
    !Array.isArray(data.terminalArrivals) ||
    !Array.isArray(data.confirmedChunkIds) ||
    data.terminalArrivals.length > graph.edges.length * 2 ||
    data.confirmedChunkIds.length > graph.chunks.length
  )
    throw new Error('Invalid checkpoint schema or walk/graph binding');
  let previous: Interval | undefined;
  const intervals: Interval[] = [];
  for (const interval of data.confirmedIntervals) {
    const edge = graph.edges[interval?.edgeId - 1];
    if (
      !Number.isSafeInteger(interval?.edgeId) ||
      !edge?.required ||
      !Number.isFinite(interval.startM) ||
      !Number.isFinite(interval.endM) ||
      interval.startM < 0 ||
      interval.endM > edge.lengthM ||
      interval.endM - interval.startM < 1e-8 ||
      (previous &&
        (interval.edgeId < previous.edgeId ||
          (interval.edgeId === previous.edgeId && interval.startM <= previous.endM + 1e-8)))
    )
      throw new Error('Invalid/noncanonical confirmed intervals');
    intervals.push({ edgeId: interval.edgeId, startM: interval.startM, endM: interval.endM });
    previous = interval;
  }
  const arrivals = data.terminalArrivals.map((arrival) => {
    const edge = graph.edges[arrival?.edgeId - 1];
    const start = arrival?.endpoint === 'start';
    if (
      !Number.isSafeInteger(arrival?.edgeId) ||
      !edge?.required ||
      !['start', 'end'].includes(arrival.endpoint) ||
      (start
        ? edge.startKind !== 'dead-end' || !edge.backwardAllowed
        : edge.endKind !== 'dead-end' || !edge.forwardAllowed) ||
      !intervals.some(
        (interval) =>
          interval.edgeId === edge.id &&
          (start
            ? interval.startM <= Math.min(1, edge.lengthM * 0.1)
            : edge.lengthM - interval.endM <= Math.min(1, edge.lengthM * 0.1)),
      )
    )
      throw new Error('Invalid confirmed terminal arrival');
    return { edgeId: arrival.edgeId, endpoint: arrival.endpoint };
  });
  arrivals.sort((a, b) => a.edgeId - b.edgeId || a.endpoint.localeCompare(b.endpoint));
  const keys = new Set(arrivals.map((arrival) => arrival.edgeId + ':' + arrival.endpoint));
  if (keys.size !== arrivals.length) throw new Error('Duplicate terminal arrivals');
  const ids = confirmedChunkIds(graph, intervals, keys);
  if ((intervals.length || arrivals.length || ids.length) && data.lastSeenTimestampMs === null)
    throw new Error('Confirmed progress needs a replay watermark');
  const checkpoint: MatcherCheckpoint = {
    schemaVersion: 1,
    algorithmVersion: 'm0-greedy-v1',
    walkId: binding.walkId,
    graphFingerprint: binding.graphFingerprint,
    confirmedIntervals: intervals,
    terminalArrivals: arrivals,
    confirmedChunkIds: ids,
    lastSeenTimestampMs: data.lastSeenTimestampMs,
    sealed: data.sealed,
  };
  // Also rejects extra nested fields and unsupported persisted raw-fix/candidate state.
  if (canonicalJson(data) !== canonicalJson(checkpoint))
    throw new Error('Checkpoint derived IDs or fields are invalid');
  return checkpoint;
}
