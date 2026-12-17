import type { Chunk, Interval } from '../../graph-codec/src/types.ts';
import { unionIntervals } from './intervals.ts';
export interface CoverageArc {
  from: number;
  to: number;
  /** Intervals common to every equal-route alternative on this arc, after motion gating. */
  intervals: readonly Interval[];
}
export interface CoverageLattice {
  stateCounts: number[];
  allowedStartStates: boolean[];
  allowedFinalStates: boolean[];
  /** Layer zero has no incoming arcs. Every other layer connects index-1 to index. */
  incoming: CoverageArc[][];
}
export interface TrajectoryBudget {
  work: number;
  atoms: number;
  maxWork: number;
  maxAtoms: number;
}
export interface TrajectoryCoverage {
  intervals: Interval[];
  assessedChunks: number;
  atoms: number;
  work: number;
  method: string;
}
const EPS = 1e-8;
function spend(budget: TrajectoryBudget, amount = 1) {
  budget.work += amount;
  if (budget.work > budget.maxWork)
    throw new Error(
      'Offline trajectory-confidence work budget exceeded; no partial result emitted',
    );
}
/**
 * Exact set intersection over complete paths in a supplied DAG, not intersections
 * at each timestamp. A path unions all its traversals; different paths may cross
 * a spatial cell at different observation times and still agree on coverage.
 *
 * HMM supplies a conservative superset of near-optimal paths. A guarantee for
 * every path in that superset is a valid lower bound, not calibrated probability.
 */
export function trajectoryCoverage(
  lattice: CoverageLattice,
  chunks: readonly Chunk[],
  budget: TrajectoryBudget,
): TrajectoryCoverage {
  if (
    ![budget.work, budget.atoms, budget.maxWork, budget.maxAtoms].every(
      (value) => Number.isSafeInteger(value) && value >= 0,
    ) ||
    budget.maxWork < 1 ||
    budget.maxAtoms < 1
  )
    throw new Error('Invalid trajectory-confidence budget');
  if (
    !lattice.stateCounts.length ||
    lattice.incoming.length !== lattice.stateCounts.length ||
    lattice.allowedStartStates.length !== lattice.stateCounts[0] ||
    lattice.allowedFinalStates.length !== lattice.stateCounts[lattice.stateCounts.length - 1]
  )
    throw new Error('Invalid coverage lattice');
  if (
    lattice.stateCounts.some((count) => !Number.isSafeInteger(count) || count < 1 || count > 64) ||
    lattice.allowedStartStates.some((value) => typeof value !== 'boolean') ||
    lattice.allowedFinalStates.some((value) => typeof value !== 'boolean')
  )
    throw new Error('Invalid coverage lattice state bounds');
  const beginWork = budget.work,
    beginAtoms = budget.atoms;
  const reachable = lattice.allowedStartStates.slice();
  let previousReachable = reachable;
  for (let layer = 1; layer < lattice.stateCounts.length; layer++) {
    const next = Array<boolean>(lattice.stateCounts[layer]).fill(false);
    for (const arc of lattice.incoming[layer]) {
      spend(budget);
      if (
        !Number.isSafeInteger(arc.from) ||
        !Number.isSafeInteger(arc.to) ||
        arc.from < 0 ||
        arc.to < 0 ||
        arc.from >= lattice.stateCounts[layer - 1] ||
        arc.to >= lattice.stateCounts[layer]
      )
        throw new Error('Invalid coverage arc');
      if (previousReachable[arc.from]) next[arc.to] = true;
    }
    previousReachable = next;
  }
  if (!previousReachable.some((value, state) => value && lattice.allowedFinalStates[state]))
    throw new Error('Trajectory confidence lattice has no complete path');
  const byEdge = new Map<number, { arc: CoverageArc; intervals: Interval[] }[]>();
  for (let layer = 1; layer < lattice.incoming.length; layer++) {
    for (const arc of lattice.incoming[layer]) {
      spend(budget);
      if (
        !Number.isSafeInteger(arc.from) ||
        !Number.isSafeInteger(arc.to) ||
        arc.from < 0 ||
        arc.to < 0 ||
        arc.from >= lattice.stateCounts[layer - 1] ||
        arc.to >= lattice.stateCounts[layer]
      )
        throw new Error('Invalid coverage arc');
      for (const interval of arc.intervals) {
        spend(budget);
        if (
          !Number.isSafeInteger(interval.edgeId) ||
          interval.edgeId < 1 ||
          !Number.isFinite(interval.startM) ||
          !Number.isFinite(interval.endM) ||
          interval.startM < 0 ||
          interval.endM < 0
        )
          throw new Error('Invalid trajectory interval');
      }
      const normalized = unionIntervals(arc.intervals);
      const grouped = new Map<number, Interval[]>();
      for (const interval of normalized) {
        if (
          !Number.isSafeInteger(interval.edgeId) ||
          !Number.isFinite(interval.startM) ||
          !Number.isFinite(interval.endM)
        )
          throw new Error('Invalid trajectory interval');
        const values = grouped.get(interval.edgeId) ?? [];
        values.push(interval);
        grouped.set(interval.edgeId, values);
      }
      for (const [edgeId, intervals] of grouped) {
        const values = byEdge.get(edgeId) ?? [];
        values.push({ arc, intervals });
        byEdge.set(edgeId, values);
      }
    }
  }
  const guaranteed: Interval[] = [];
  let assessedChunks = 0;
  for (const chunk of chunks) {
    if (!chunk.required) continue;
    const affecting = (byEdge.get(chunk.edgeId) ?? [])
      .map((item) => ({
        arc: item.arc,
        intervals: item.intervals
          .map((interval) => ({
            edgeId: chunk.edgeId,
            startM: Math.max(chunk.startM, interval.startM),
            endM: Math.min(chunk.endM, interval.endM),
          }))
          .filter((interval) => interval.endM - interval.startM > EPS),
      }))
      .filter((item) => item.intervals.length);
    if (!affecting.length) continue;
    assessedChunks++;
    // Atom boundaries are actual route endpoints, not rounded metre bins. Every
    // arc covers whole atoms; partial progress across consecutive fixes is retained.
    const boundaries = [
      ...new Set([
        chunk.startM,
        chunk.endM,
        ...affecting.flatMap((item) => item.intervals.flatMap((i) => [i.startM, i.endM])),
      ]),
    ].sort((a, b) => a - b);
    const cells: [number, number][] = [];
    for (let index = 1; index < boundaries.length; index++)
      if (boundaries[index] - boundaries[index - 1] > EPS)
        cells.push([boundaries[index - 1], boundaries[index]]);
    budget.atoms += cells.length;
    if (cells.length > 4096 || budget.atoms > budget.maxAtoms)
      throw new Error(
        'Offline trajectory-confidence atom budget exceeded; no partial result emitted',
      );
    const words = Math.ceil(cells.length / 32);
    const masks = new Map<CoverageArc, Uint32Array>();
    for (const item of affecting) {
      const mask = new Uint32Array(words);
      for (let atom = 0; atom < cells.length; atom++) {
        spend(budget);
        const [start, end] = cells[atom];
        // No endpoint expansion: atom containment uses the actual metric limits.
        if (item.intervals.some((interval) => interval.startM <= start && interval.endM >= end))
          mask[atom >>> 5] |= 1 << (atom & 31);
      }
      masks.set(item.arc, mask);
    }
    let states: (Uint32Array | null)[] = lattice.allowedStartStates.map((allowed) =>
      allowed ? new Uint32Array(words) : null,
    );
    for (let layer = 1; layer < lattice.stateCounts.length; layer++) {
      const next: (Uint32Array | null)[] = Array.from(
        { length: lattice.stateCounts[layer] },
        () => null,
      );
      for (const arc of lattice.incoming[layer]) {
        const previous = states[arc.from];
        if (!previous) continue;
        const mask = masks.get(arc);
        let destination = next[arc.to];
        const first = destination === null;
        if (first) {
          destination = new Uint32Array(words);
          next[arc.to] = destination;
        }
        for (let word = 0; word < words; word++) {
          spend(budget);
          const covered = previous[word] | (mask?.[word] ?? 0);
          if (first) destination![word] = covered;
          else destination![word] &= covered;
        }
      }
      states = next;
    }
    let final: Uint32Array | null = null;
    for (let state = 0; state < states.length; state++) {
      if (!lattice.allowedFinalStates[state] || states[state] === null) continue;
      if (final === null) final = states[state]!.slice();
      else
        for (let word = 0; word < words; word++) {
          spend(budget);
          final[word] &= states[state]![word];
        }
    }
    if (final === null) throw new Error('Trajectory confidence lattice has no complete path');
    for (let atom = 0; atom < cells.length; atom++)
      if ((final[atom >>> 5] & (1 << (atom & 31))) !== 0)
        guaranteed.push({ edgeId: chunk.edgeId, startM: cells[atom][0], endM: cells[atom][1] });
  }
  return {
    intervals: unionIntervals(guaranteed),
    assessedChunks,
    atoms: budget.atoms - beginAtoms,
    work: budget.work - beginWork,
    method:
      'Intersection of spatial interval unions over complete paths in the globally near-optimal-arc DAG; conservative model-relative lower bound, not probability or independent truth',
  };
}
