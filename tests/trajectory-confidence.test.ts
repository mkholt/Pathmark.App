import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { trajectoryCoverage } from '../packages/offline-matcher/src/trajectory-confidence.ts';
import type {
  CoverageLattice,
  CoverageArc,
  TrajectoryBudget,
} from '../packages/offline-matcher/src/trajectory-confidence.ts';
import { unionIntervals, commonIntervals } from '../packages/offline-matcher/src/intervals.ts';
import type { Chunk, Interval, ImportInput, Point } from '../packages/graph-codec/src/types.ts';
import { buildGraph } from '../packages/graph-codec/src/index.ts';
import { matchOffline } from '../packages/offline-matcher/src/index.ts';
const chunk: Chunk = { id: 1, edgeId: 1, startM: 0, endM: 15, required: true, terminalAt: null };
const interval = (startM = 0, endM = 15, edgeId = 1): Interval => ({ edgeId, startM, endM });
const budget = (): TrajectoryBudget => ({ work: 0, atoms: 0, maxWork: 500000, maxAtoms: 10000 });
function twoPaths(
  firstA: Interval[],
  firstB: Interval[],
  secondA: Interval[],
  secondB: Interval[],
): CoverageLattice {
  return {
    stateCounts: [1, 2, 1],
    allowedStartStates: [true],
    allowedFinalStates: [true],
    incoming: [
      [],
      [
        { from: 0, to: 0, intervals: firstA },
        { from: 0, to: 1, intervals: firstB },
      ],
      [
        { from: 0, to: 0, intervals: secondA },
        { from: 1, to: 0, intervals: secondB },
      ],
    ],
  };
}
test('complete trajectories agree on a piece traversed at different times despite empty timestamp-level intersection', () => {
  const lattice = twoPaths([interval()], [], [], [interval()]);
  assert.deepEqual(commonIntervals([[interval()], []]), []);
  assert.deepEqual(trajectoryCoverage(lattice, [chunk], budget()).intervals, [interval()]);
});
test('partial piece traversal across differently timed fixes is unioned per trajectory before comparing routes', () => {
  const lattice = twoPaths(
    [interval(0, 7)],
    [interval(0, 5)],
    [interval(7, 15)],
    [interval(5, 15)],
  );
  assert.deepEqual(trajectoryCoverage(lattice, [chunk], budget()).intervals, [interval()]);
});
test('genuinely competing roads are not promoted by union or greatest total covered distance', () => {
  const other = { ...chunk, id: 2, edgeId: 2 };
  const lattice = twoPaths([interval()], [], [], [interval(0, 15, 2)]);
  assert.deepEqual(trajectoryCoverage(lattice, [chunk, other], budget()).intervals, []);
});
test('endpoint and near-coverage observations never fill the untraversed tail', () => {
  const lattice = twoPaths(
    [interval(1, 10)],
    [interval(4, 12)],
    [interval(10, 15)],
    [interval(12, 15)],
  );
  assert.deepEqual(trajectoryCoverage(lattice, [chunk], budget()).intervals, [interval(4, 15)]);
});
test('context-only pieces do not become trajectory coverage; unrelated final states remain alternatives', () => {
  const lattice: CoverageLattice = {
    stateCounts: [1, 2],
    allowedStartStates: [true],
    allowedFinalStates: [true, true],
    incoming: [
      [],
      [
        { from: 0, to: 0, intervals: [interval()] },
        { from: 0, to: 1, intervals: [] },
      ],
    ],
  };
  assert.deepEqual(trajectoryCoverage(lattice, [chunk], budget()).intervals, []);
  assert.equal(
    trajectoryCoverage(
      twoPaths([interval()], [], [], [interval()]),
      [{ ...chunk, required: false }],
      budget(),
    ).assessedChunks,
    0,
  );
});
test('unreachable candidate states cannot vote away coverage from every complete path', () => {
  const lattice: CoverageLattice = {
    stateCounts: [2, 2],
    allowedStartStates: [true, false],
    allowedFinalStates: [true, false],
    incoming: [
      [],
      [
        { from: 0, to: 0, intervals: [interval()] },
        { from: 1, to: 1, intervals: [] },
      ],
    ],
  };
  assert.deepEqual(trajectoryCoverage(lattice, [chunk], budget()).intervals, [interval()]);
});
test('work and atom limits fail explicitly rather than returning an apparently confident partial answer', () => {
  const lattice = twoPaths([interval()], [], [], [interval()]);
  assert.throws(
    () => trajectoryCoverage(lattice, [chunk], { ...budget(), maxWork: 1 }),
    /work budget/,
  );
  assert.throws(
    () =>
      trajectoryCoverage(
        twoPaths([interval(0, 7)], [interval(0, 5)], [interval(7, 15)], [interval(5, 15)]),
        [chunk],
        { ...budget(), maxAtoms: 1 },
      ),
    /atom budget/,
  );
  const invalid = {
    ...lattice,
    incoming: [[], [{ from: 100, to: 0, intervals: [interval()] }], lattice.incoming[2]],
  };
  assert.throws(() => trajectoryCoverage(invalid, [chunk], budget()), /arc/);
});
function enumerate(lattice: CoverageLattice): Interval[][] {
  let paths: { state: number; intervals: Interval[] }[] = lattice.allowedStartStates.flatMap(
    (allowed, state) => (allowed ? [{ state, intervals: [] }] : []),
  );
  for (let layer = 1; layer < lattice.stateCounts.length; layer++) {
    const next: typeof paths = [];
    for (const path of paths)
      for (const arc of lattice.incoming[layer])
        if (arc.from === path.state)
          next.push({ state: arc.to, intervals: [...path.intervals, ...arc.intervals] });
    paths = next;
  }
  return paths
    .filter((p) => lattice.allowedFinalStates[p.state])
    .map((p) => unionIntervals(p.intervals));
}
test('bounded-path dynamic program matches exhaustive route-union intersection on deterministic small lattices', () => {
  let seed = 1729;
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let n = 0; n < 50; n++) {
    const counts = [1, 2, 2, 1];
    const incoming: CoverageArc[][] = [[]];
    for (let layer = 1; layer < counts.length; layer++) {
      const arcs: CoverageArc[] = [];
      for (let from = 0; from < counts[layer - 1]; from++)
        for (let to = 0; to < counts[layer]; to++) {
          const a = Math.floor(random() * 5) * 3,
            b = Math.floor(random() * 5) * 3 + 3;
          arcs.push({
            from,
            to,
            intervals: random() < 0.3 ? [] : [interval(Math.min(a, b), Math.max(a, b))],
          });
        }
      incoming.push(arcs);
    }
    const lattice = {
      stateCounts: counts,
      allowedStartStates: [true],
      allowedFinalStates: [true],
      incoming,
    };
    assert.deepEqual(
      trajectoryCoverage(lattice, [chunk], budget()).intervals,
      commonIntervals(enumerate(lattice)),
    );
  }
});
const input = JSON.parse(
  readFileSync(new URL('./fixtures/synthetic.graph-input.json', import.meta.url), 'utf8'),
) as ImportInput;
function line(y = 0, required = true, key = 'road', from = 'a', to = 'b') {
  return {
    ...input.edges[0],
    key,
    from,
    to,
    geometry: [
      [0, y],
      [120, y],
    ] as Point[],
    required,
    startKind: 'boundary' as const,
    endKind: 'boundary' as const,
  };
}
const fixes = (y = 0) =>
  Array.from({ length: 41 }, (_, n) => ({ x: n * 3, y, accuracyM: 5, timestampMs: n * 2000 }));
test('equal-distance parallel-road whole trajectories remain uncertain after HMM integration', () => {
  const graph = buildGraph({
    ...input,
    edges: [line(0, true, 'a', 'a', 'b'), line(10, true, 'b', 'c', 'd')],
  });
  const result = matchOffline(graph, fixes(5));
  assert.ok(result.supportedChunkIds.length > 0);
  assert.deepEqual(result.trajectoryConfidentChunkIds, []);
});
test('stationary jitter cannot obtain trajectory coverage, and coverage intervals never include context edges', () => {
  const graph = buildGraph({ ...input, edges: [line()] });
  const result = matchOffline(
    graph,
    Array.from({ length: 60 }, (_, n) => ({
      x: 45 + (n % 2),
      y: 0,
      accuracyM: 5,
      timestampMs: n * 2000,
    })),
  );
  assert.deepEqual(result.trajectoryConfidentChunkIds, []);
  assert.deepEqual(result.trajectoryConfidentIntervals, []);
  const context = buildGraph({ ...input, edges: [line(0, false)] });
  assert.deepEqual(matchOffline(context, fixes()).trajectoryConfidentChunkIds, []);
});
test('trajectory proof adds no candidate routes, changes no Viterbi states, and old transition proof is a lower bound', () => {
  const graph = buildGraph({ ...input, edges: [line()] });
  const observations = fixes();
  const before = JSON.stringify({ graph, observations }),
    result = matchOffline(graph, observations);
  assert.equal(JSON.stringify({ graph, observations }), before);
  assert.ok(
    result.trajectoryConfidentChunkIds.every((id) => result.supportedChunkIds.includes(id)),
  );
  assert.ok(
    result.confidentChunkIds.every((id) => result.trajectoryConfidentChunkIds.includes(id)),
  );
  assert.ok(
    result.trajectoryPieceEvidence.every(
      (e) => e.lowerBoundCoveredM >= 0 && e.lowerBoundCoveredM <= e.pieceLengthM + 1e-7,
    ),
  );
  assert.throws(
    () => matchOffline(graph, observations, { maxTrajectoryWork: 1 }),
    /trajectory-confidence work/,
  );
  assert.throws(
    () => matchOffline(graph, observations, { maxTrajectoryAtoms: 1 }),
    /trajectory-confidence atom/,
  );
});

test('spatial consensus bitsets handle more than 32/64 atoms without phantom or missing coverage', () => {
  const first: Interval[] = [],
    second: Interval[] = [];
  for (let n = 0; n < 70; n++) {
    const a = (n * 15) / 70,
      b = ((n + 1) * 15) / 70;
    if (n % 2 === 0) first.push(interval(a, b));
    else second.push(interval(a, b));
  }
  const lattice = twoPaths(first, second, second, first);
  const result = trajectoryCoverage(lattice, [chunk], budget());
  assert.ok(result.atoms > 64);
  assert.deepEqual(result.intervals, [interval()]);
});
test('a disconnected coverage lattice cannot manufacture vacuous universal confidence', () => {
  const lattice: CoverageLattice = {
    stateCounts: [1, 1, 1],
    allowedStartStates: [true],
    allowedFinalStates: [true],
    incoming: [[], [{ from: 0, to: 0, intervals: [interval()] }], []],
  };
  assert.throws(() => trajectoryCoverage(lattice, [chunk], budget()), /no complete path/);
});

test('malformed metric evidence is rejected, not silently discarded to create a confident route', () => {
  for (const bad of [
    interval(NaN, 15),
    interval(0, Infinity),
    interval(-1, 15),
    interval(0, 15, 0),
  ]) {
    const lattice = twoPaths([bad], [], [], [interval()]);
    assert.throws(() => trajectoryCoverage(lattice, [chunk], budget()), /interval/);
  }
  assert.throws(
    () =>
      trajectoryCoverage(twoPaths([interval()], [], [], [interval()]), [chunk], {
        ...budget(),
        maxWork: NaN,
      }),
    /budget/,
  );
});
