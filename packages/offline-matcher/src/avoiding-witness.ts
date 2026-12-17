import type { Chunk, Interval } from '../../graph-codec/src/types.ts';
import type { Position } from '../../matcher/src/routes.ts';
export interface CostedArc {
  from: number;
  to: number;
  cost: number;
  movementSupported: boolean;
  routes: readonly (readonly Interval[])[];
}
export interface CostedLattice {
  startCosts: number[];
  layers: { fixIndex: number; positions: Position[]; incoming: CostedArc[] }[];
}
export interface AvoidingWitness {
  chunkId: number;
  status:
    'near-optimal-complete-avoidance' | 'higher-cost-complete-avoidance' | 'no-complete-avoidance';
  bestCost: number;
  avoidingCost: number | null;
  costDelta: number | null;
  positions: { fixIndex: number; edgeId: number; offsetM: number }[];
  steps: {
    fromFixIndex: number;
    toFixIndex: number;
    movementSupported: boolean;
    intervals: Interval[];
  }[];
  limitation: string;
}
export interface WitnessBudget {
  work: number;
  maximum: number;
}
function spend(budget: WitnessBudget) {
  if (++budget.work > budget.maximum)
    throw new Error('Offline avoiding-witness budget exceeded; no partial result emitted');
}
const overlaps = (route: readonly Interval[], chunk: Chunk) =>
  route.some(
    (i) =>
      i.edgeId === chunk.edgeId &&
      Math.min(Math.max(i.startM, i.endM), chunk.endM) -
        Math.max(Math.min(i.startM, i.endM), chunk.startM) >
        1e-8,
  );
/** Minimum-cost COMPLETE trajectory with zero movement-supported overlap of this piece.
 * A near-optimal witness proves piece avoidance is genuinely possible within this
 * model. No witness is NOT proof of 90% coverage: paths may visit only part of it. */
export function minimumAvoidingTrajectory(
  lattice: CostedLattice,
  chunk: Chunk,
  bestCost: number,
  margin: number,
  budget: WitnessBudget,
): AvoidingWitness {
  if (
    !lattice.layers.length ||
    lattice.startCosts.length !== lattice.layers[0].positions.length ||
    !Number.isFinite(bestCost) ||
    !Number.isFinite(margin) ||
    margin <= 0 ||
    !chunk.required ||
    !Number.isSafeInteger(chunk.id) ||
    chunk.id < 1 ||
    !Number.isSafeInteger(chunk.edgeId) ||
    chunk.edgeId < 1 ||
    !Number.isFinite(chunk.startM) ||
    !Number.isFinite(chunk.endM) ||
    chunk.startM < 0 ||
    chunk.endM <= chunk.startM ||
    lattice.startCosts.some(
      (value) => value !== Infinity && (!Number.isFinite(value) || value < 0),
    ) ||
    !Number.isSafeInteger(budget.work) ||
    budget.work < 0 ||
    !Number.isSafeInteger(budget.maximum) ||
    budget.maximum < 1
  )
    throw new Error('Invalid avoiding-witness input');
  let costs = lattice.startCosts.slice();
  const pointers: { from: number; route: readonly Interval[]; movementSupported: boolean }[][] =
    lattice.layers.map((layer) =>
      layer.positions.map(() => ({ from: -1, route: [], movementSupported: false })),
    );
  for (let index = 1; index < lattice.layers.length; index++) {
    const next = Array<number>(lattice.layers[index].positions.length).fill(Infinity);
    for (const arc of lattice.layers[index].incoming) {
      spend(budget);
      if (
        !Number.isSafeInteger(arc.from) ||
        !Number.isSafeInteger(arc.to) ||
        arc.from < 0 ||
        arc.to < 0 ||
        arc.from >= costs.length ||
        arc.to >= next.length ||
        !Number.isFinite(arc.cost) ||
        arc.cost < 0
      )
        throw new Error('Invalid avoiding-witness arc');
      for (const route of arc.routes)
        for (const interval of route) {
          spend(budget);
          if (
            !Number.isSafeInteger(interval.edgeId) ||
            interval.edgeId < 1 ||
            !Number.isFinite(interval.startM) ||
            !Number.isFinite(interval.endM) ||
            interval.startM < 0 ||
            interval.endM < 0
          )
            throw new Error('Invalid avoiding-witness route interval');
        }
      if (!Number.isFinite(costs[arc.from])) continue;
      const route = arc.routes.find(
        (candidate) => !arc.movementSupported || !overlaps(candidate, chunk),
      );
      if (!route) continue;
      const total = costs[arc.from] + arc.cost;
      if (total < next[arc.to]) {
        next[arc.to] = total;
        pointers[index][arc.to] = {
          from: arc.from,
          route,
          movementSupported: arc.movementSupported,
        };
      }
    }
    costs = next;
  }
  const value = Math.min(...costs);
  const limitation =
    'Zero supported-overlap counterexample only. Absence of a near-optimal avoider does not prove full or 90% piece coverage, calibrated probability, or physical ground truth.';
  if (!Number.isFinite(value))
    return {
      chunkId: chunk.id,
      status: 'no-complete-avoidance',
      bestCost,
      avoidingCost: null,
      costDelta: null,
      positions: [],
      steps: [],
      limitation,
    };
  let state = costs.indexOf(value);
  const states = Array<number>(lattice.layers.length);
  states[states.length - 1] = state;
  const steps: AvoidingWitness['steps'] = [];
  for (let index = lattice.layers.length - 1; index > 0; index--) {
    const pointer = pointers[index][state];
    if (pointer.from < 0) throw new Error('Broken avoiding-witness path');
    steps.push({
      fromFixIndex: lattice.layers[index - 1].fixIndex,
      toFixIndex: lattice.layers[index].fixIndex,
      movementSupported: pointer.movementSupported,
      intervals: pointer.route.map((i) => ({ ...i })),
    });
    state = pointer.from;
    states[index - 1] = state;
  }
  steps.reverse();
  const delta = Math.max(0, value - bestCost);
  return {
    chunkId: chunk.id,
    status:
      delta <= margin + 1e-8 ? 'near-optimal-complete-avoidance' : 'higher-cost-complete-avoidance',
    bestCost,
    avoidingCost: value,
    costDelta: delta,
    positions: lattice.layers.map((layer, index) => ({
      fixIndex: layer.fixIndex,
      ...layer.positions[states[index]],
    })),
    steps,
    limitation,
  };
}
