import test from 'node:test';
import assert from 'node:assert/strict';
import { minimumAvoidingTrajectory } from '../packages/offline-matcher/src/avoiding-witness.ts';
import type { CostedLattice } from '../packages/offline-matcher/src/avoiding-witness.ts';
import type { Chunk, Interval } from '../packages/graph-codec/src/types.ts';
const chunk: Chunk = { id: 1, edgeId: 1, startM: 0, endM: 15, required: true, terminalAt: null };
const covered: Interval[] = [{ edgeId: 1, startM: 0, endM: 15 }];
const budget = () => ({ work: 0, maximum: 10000 });
function lattice(avoidCost: number): CostedLattice {
  return {
    startCosts: [0],
    layers: [
      { fixIndex: 0, positions: [{ edgeId: 1, offsetM: 0 }], incoming: [] },
      {
        fixIndex: 1,
        positions: [
          { edgeId: 1, offsetM: 15 },
          { edgeId: 2, offsetM: 15 },
        ],
        incoming: [
          { from: 0, to: 0, cost: 0, movementSupported: true, routes: [covered] },
          {
            from: 0,
            to: 1,
            cost: avoidCost,
            movementSupported: true,
            routes: [[{ edgeId: 2, startM: 0, endM: 15 }]],
          },
        ],
      },
      {
        fixIndex: 2,
        positions: [{ edgeId: 3, offsetM: 0 }],
        incoming: [
          { from: 0, to: 0, cost: 0, movementSupported: true, routes: [[]] },
          { from: 1, to: 0, cost: 0, movementSupported: true, routes: [[]] },
        ],
      },
    ],
  };
}
test('near-optimal complete avoidance returns the lowest-cost alternate full route, not a local hypothesis', () => {
  const result = minimumAvoidingTrajectory(lattice(0.5), chunk, 0, 2, budget());
  assert.equal(result.status, 'near-optimal-complete-avoidance');
  assert.equal(result.costDelta, 0.5);
  assert.deepEqual(
    result.positions.map((p) => p.edgeId),
    [1, 2, 3],
  );
  assert.equal(result.steps.length, 2);
  assert.ok(result.steps.flatMap((s) => s.intervals).every((i) => i.edgeId !== 1));
});
test('higher-cost recombination is distinguished from a true near-optimal counterexample', () => {
  const result = minimumAvoidingTrajectory(lattice(3), chunk, 0, 2, budget());
  assert.equal(result.status, 'higher-cost-complete-avoidance');
  assert.equal(result.costDelta, 3);
});
test('no zero-overlap route is not claimed as complete piece-coverage proof', () => {
  const g = lattice(1);
  g.layers[1].incoming = g.layers[1].incoming.map((arc) => ({
    ...arc,
    routes: [[{ edgeId: 1, startM: 0, endM: 1 }]],
  }));
  const result = minimumAvoidingTrajectory(g, chunk, 0, 2, budget());
  assert.equal(result.status, 'no-complete-avoidance');
  assert.equal(result.avoidingCost, null);
  assert.match(result.limitation, /does not prove full or 90%/);
});
test('equal-shortest route variants can provide a genuine avoidance without hiding alternate edge routes', () => {
  const g = lattice(5);
  g.layers[1].incoming[0].routes = [covered, [{ edgeId: 2, startM: 0, endM: 15 }]];
  const result = minimumAvoidingTrajectory(g, chunk, 0, 2, budget());
  assert.equal(result.costDelta, 0);
  assert.equal(result.status, 'near-optimal-complete-avoidance');
  assert.equal(result.steps[0].intervals[0].edgeId, 2);
});
test('motion-unsupported routes do not count as traversed coverage in a witness', () => {
  const g = lattice(5);
  g.layers[1].incoming[0].movementSupported = false;
  assert.equal(minimumAvoidingTrajectory(g, chunk, 0, 2, budget()).costDelta, 0);
});
test('budget exhaustion emits no partial witness and input graph is not mutated', () => {
  const g = lattice(0.5),
    before = JSON.stringify(g);
  assert.throws(() => minimumAvoidingTrajectory(g, chunk, 0, 2, { work: 0, maximum: 1 }), /budget/);
  minimumAvoidingTrajectory(g, chunk, 0, 2, budget());
  assert.equal(JSON.stringify(g), before);
});
test('complete-path costs match exhaustive enumeration over deterministic small lattices', () => {
  let seed = 9281;
  const rand = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let example = 0; example < 30; example++) {
    const g: CostedLattice = {
      startCosts: [0, 1],
      layers: [
        {
          fixIndex: 0,
          positions: [
            { edgeId: 1, offsetM: 0 },
            { edgeId: 2, offsetM: 0 },
          ],
          incoming: [],
        },
      ],
    };
    for (let n = 1; n < 4; n++) {
      const incoming = [];
      for (let from = 0; from < 2; from++)
        for (let to = 0; to < 2; to++)
          incoming.push({
            from,
            to,
            cost: Math.floor(rand() * 4),
            movementSupported: true,
            routes: [rand() < 0.4 ? covered : []],
          });
      g.layers.push({
        fixIndex: n,
        positions: [
          { edgeId: 1, offsetM: n },
          { edgeId: 2, offsetM: n },
        ],
        incoming,
      });
    }
    let paths = g.startCosts.map((cost, state) => ({ cost, state, overlap: false }));
    for (const layer of g.layers.slice(1))
      paths = paths.flatMap((p) =>
        layer.incoming
          .filter((a) => a.from === p.state)
          .map((a) => ({
            cost: p.cost + a.cost,
            state: a.to,
            overlap: p.overlap || a.routes[0].length > 0,
          })),
      );
    const best = Math.min(...paths.map((p) => p.cost)),
      avoid = Math.min(...paths.filter((p) => !p.overlap).map((p) => p.cost));
    const result = minimumAvoidingTrajectory(g, chunk, best, 2, budget());
    assert.equal(result.avoidingCost, Number.isFinite(avoid) ? avoid : null);
  }
});

test('invalid diagnostic metric routes and cost inputs fail rather than producing a misleading counterexample', () => {
  const g = lattice(0.5);
  g.layers[1].incoming[0].routes = [[{ edgeId: 1, startM: NaN, endM: 15 }]];
  assert.throws(() => minimumAvoidingTrajectory(g, chunk, 0, 2, budget()), /interval/);
  assert.throws(
    () => minimumAvoidingTrajectory(lattice(0.5), { ...chunk, endM: NaN }, 0, 2, budget()),
    /input/,
  );
  const cost = lattice(0.5);
  cost.startCosts = [NaN];
  assert.throws(() => minimumAvoidingTrajectory(cost, chunk, 0, 2, budget()), /input/);
});
