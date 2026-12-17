import { coverageRelevance } from './coverage-relevance.ts';
import type { ReviewedPathCoverage, CoverageRelevance } from './coverage-relevance.ts';
import { minimumAvoidingTrajectory } from './avoiding-witness.ts';
import type { AvoidingWitness, CostedLattice, WitnessBudget } from './avoiding-witness.ts';
import { trajectoryCoverage } from './trajectory-confidence.ts';
import type {
  CoverageLattice,
  TrajectoryBudget,
  TrajectoryCoverage,
} from './trajectory-confidence.ts';
import { distance, projectCandidates } from '../../graph-codec/src/geometry.ts';
import type { GraphPackage, Interval } from '../../graph-codec/src/types.ts';
import type { Fix } from '../../matcher/src/index.ts';
import type { Position, Route } from '../../matcher/src/routes.ts';
import { OfflineRouter } from './routing.ts';
import { commonIntervals, unionIntervals } from './intervals.ts';
export const OFFLINE_HMM_VERSION = 'offline-pedestrian-hmm-v3';
export interface HmmOptions {
  sigmaFloorM: number;
  candidateRadiusM: number;
  maxCandidateRadiusM: number;
  maxCandidates: number;
  maxGapMs: number;
  maxSpeedMps: number;
  maxRouteM: number;
  transitionScaleM: number;
  confidenceCostDelta: number;
  routingBudget: number;
  motionWindowMs: number;
  minimumMotionM: number;
  maxObservations: number;
  maxLatticeArcs: number;
  maxMotionPairs: number;
  maxTrajectoryWork: number;
  maxTrajectoryAtoms: number;
  maxWitnessWork: number;
}
export const DEFAULT_HMM_OPTIONS: Readonly<HmmOptions> = {
  sigmaFloorM: 5,
  candidateRadiusM: 30,
  maxCandidateRadiusM: 50,
  maxCandidates: 32,
  maxGapMs: 30000,
  maxSpeedMps: 3,
  maxRouteM: 200,
  transitionScaleM: 10,
  confidenceCostDelta: 2,
  routingBudget: 4096,
  motionWindowMs: 30000,
  minimumMotionM: 6,
  maxObservations: 10000,
  maxLatticeArcs: 2000000,
  maxMotionPairs: 2000000,
  maxTrajectoryWork: 50000000,
  maxTrajectoryAtoms: 100000,
  maxWitnessWork: 5000000,
};
export type BreakReason =
  | 'invalid-fix'
  | 'mocked'
  | 'poor-accuracy'
  | 'stale'
  | 'gap'
  | 'no-candidate'
  | 'candidate-budget'
  | 'routing-budget'
  | 'disconnected';
export interface Candidate extends Position {
  distanceM: number;
  emissionCost: number;
}
interface Observation {
  fix: Fix;
  fixIndex: number;
  candidates: Candidate[];
}
interface Transition {
  cost: number;
  route: Route;
  tiedRoutes: Route[];
}
interface Layer {
  observation: Observation;
  forward: number[];
  backPointer: number[];
  incoming: (Transition | null)[][];
}
export interface RouteStep {
  fromFixIndex: number;
  toFixIndex: number;
  from: Position;
  to: Position;
  intervals: Interval[];
  lengthM: number;
  movementSupported: boolean;
  plausibleTransitions: number;
  routeAmbiguous: boolean;
  confidentIntervals: Interval[];
  relevanceConfidentIntervals: Interval[];
}
export interface HmmSegment {
  startFixIndex: number;
  endFixIndex: number;
  observations: number;
  score: number;
  positions: { fixIndex: number; edgeId: number; offsetM: number }[];
  steps: RouteStep[];
  trajectoryConfidence: TrajectoryCoverage;
  relevanceTrajectoryConfidence: TrajectoryCoverage;
  avoidingWitnesses: AvoidingWitness[];
}
export interface HmmResult {
  algorithm: string;
  options: HmmOptions;
  segments: HmmSegment[];
  breaks: { fixIndex: number; reason: BreakReason }[];
  bestRouteChunkIds: number[];
  supportedChunkIds: number[];
  confidentChunkIds: number[];
  trajectoryConfidentChunkIds: number[];
  trajectoryConfidentIntervals: Interval[];
  trajectoryConfidentLengthM: number;
  trajectoryPieceEvidence: {
    chunkId: number;
    lowerBoundCoveredM: number;
    pieceLengthM: number;
    fraction: number;
    confident: boolean;
  }[];
  bestIntervals: Interval[];
  supportedIntervals: Interval[];
  confidentIntervals: Interval[];
  relevanceConfidentIntervals: Interval[];
  bestLengthM: number;
  supportedLengthM: number;
  confidentLengthM: number;
  unresolvedTransitions: number;
  confidenceMeaning: string;
  trajectoryConfidenceMeaning: string;
  witnessChunkIds: number[];
  coveragePolicy: {
    policyId: string;
    policyFingerprint: string;
    associationIds: string[];
    interpretation: string;
  };
  relevanceBestIntervals: Interval[];
  relevanceSupportedIntervals: Interval[];
  relevanceTrajectoryIntervals: Interval[];
  relevanceBestChunkIds: number[];
  relevanceSupportedChunkIds: number[];
  relevanceTrajectoryConfidentChunkIds: number[];
  relevancePieceEvidence: {
    chunkId: number;
    directCoveredM: number;
    relevantLowerBoundCoveredM: number;
    mappedBestCoveredM: number;
    pieceLengthM: number;
    confident: boolean;
  }[];
  terminalPolicy: string;
  pilotGatePassed: false;
}
function checkOptions(value: Partial<HmmOptions>): HmmOptions {
  const options = { ...DEFAULT_HMM_OPTIONS, ...value };
  for (const [key, number] of Object.entries(options))
    if (!Number.isFinite(number) || number <= 0) throw new Error('Invalid HMM option: ' + key);
  for (const key of [
    'maxCandidates',
    'routingBudget',
    'maxObservations',
    'maxLatticeArcs',
    'maxMotionPairs',
    'maxTrajectoryWork',
    'maxTrajectoryAtoms',
    'maxWitnessWork',
  ] as const)
    if (!Number.isSafeInteger(options[key])) throw new Error('HMM budget must be an integer');
  if (
    options.maxCandidates > 64 ||
    options.maxWitnessWork > 50000000 ||
    options.maxTrajectoryWork > 200000000 ||
    options.maxTrajectoryAtoms > 1000000 ||
    options.routingBudget > 100000 ||
    options.maxLatticeArcs > 10000000 ||
    options.maxMotionPairs > 10000000 ||
    options.maxObservations > 100000 ||
    options.candidateRadiusM > options.maxCandidateRadiusM ||
    options.maxCandidateRadiusM > 100
  )
    throw new Error('HMM options exceed bounded offline limits');
  return options;
}
function candidates(graph: GraphPackage, fix: Fix, options: HmmOptions): Candidate[] {
  const radius = Math.min(
    options.maxCandidateRadiusM,
    Math.max(options.candidateRadiusM, fix.accuracyM * 2),
  );
  const sigma = Math.max(options.sigmaFloorM, fix.accuracyM);
  return graph.edges
    .flatMap((edge) =>
      projectCandidates(edge.geometry, [fix.x, fix.y]).map((p) => ({
        edgeId: edge.id,
        offsetM: p.offsetM,
        distanceM: p.distanceM,
        emissionCost: 0.5 * (p.distanceM / sigma) ** 2,
      })),
    )
    .filter((candidate) => candidate.distanceM <= radius)
    .sort((a, b) => a.distanceM - b.distanceM || a.edgeId - b.edgeId || a.offsetM - b.offsetM);
}
function start(observation: Observation): Layer {
  return {
    observation,
    forward: observation.candidates.map((c) => c.emissionCost),
    backPointer: observation.candidates.map(() => -1),
    incoming: [],
  };
}
function motionSupport(observations: Observation[], options: HmmOptions): boolean[] {
  let work = 0;
  return observations.map((current, index) => {
    const halfWindow = options.motionWindowMs / 2,
      timestamp = current.fix.timestampMs;
    let low = index,
      high = index;
    while (low > 0 && timestamp - observations[low - 1].fix.timestampMs <= halfWindow) low--;
    while (
      high + 1 < observations.length &&
      observations[high + 1].fix.timestampMs - timestamp <= halfWindow
    )
      high++;
    if (high - low + 1 < 3) return false;
    const nearby = observations.slice(low, high + 1);
    const accuracy = nearby.reduce((sum, o) => sum + o.fix.accuracyM, 0) / nearby.length;
    const threshold = Math.max(options.minimumMotionM, 1.5 * accuracy);
    for (let a = 0; a < nearby.length; a++)
      for (let b = a + 1; b < nearby.length; b++) {
        if (++work > options.maxMotionPairs)
          throw new Error('Offline movement pair budget exceeded; no partial match emitted');
        if (
          distance([nearby[a].fix.x, nearby[a].fix.y], [nearby[b].fix.x, nearby[b].fix.y]) >=
          threshold
        )
          return true;
      }
    return false;
  });
}
function decode(
  layers: Layer[],
  options: HmmOptions,
  graph: GraphPackage,
  budget: TrajectoryBudget,
  witnessChunkIds: readonly number[],
  witnessBudget: WitnessBudget,
  relevance: CoverageRelevance,
  coverageCutoffMs: number,
): HmmSegment {
  const count = layers.length,
    last = layers[count - 1];
  let state = last.forward.reduce(
    (best, value, index) => (value < last.forward[best] ? index : best),
    0,
  );
  const score = last.forward[state],
    path: number[] = new Array(count);
  path[count - 1] = state;
  for (let index = count - 1; index > 0; index--) {
    state = layers[index].backPointer[state];
    path[index - 1] = state;
  }
  const backward = layers.map((layer) => layer.forward.map(() => Infinity));
  backward[count - 1] = last.forward.map(() => 0);
  for (let index = count - 2; index >= 0; index--)
    for (let a = 0; a < layers[index].forward.length; a++) {
      let minimum = Infinity;
      for (let b = 0; b < layers[index + 1].forward.length; b++) {
        const t = layers[index + 1].incoming[a][b];
        if (t)
          minimum = Math.min(
            minimum,
            t.cost +
              layers[index + 1].observation.candidates[b].emissionCost +
              backward[index + 1][b],
          );
      }
      backward[index][a] = minimum;
    }
  const steps: RouteStep[] = [],
    observations = layers.map((layer) => layer.observation),
    motion = motionSupport(observations, options);
  const matureMotion = motion.map(
    (supported, index) => supported && observations[index].fix.timestampMs <= coverageCutoffMs,
  );
  const lattice: CoverageLattice = {
    stateCounts: layers.map((layer) => layer.forward.length),
    allowedStartStates: layers[0].forward.map(
      (cost, state) => cost + backward[0][state] <= score + options.confidenceCostDelta + 1e-8,
    ),
    allowedFinalStates: last.forward.map(
      (cost) => cost <= score + options.confidenceCostDelta + 1e-8,
    ),
    incoming: layers.map(() => []),
  };
  const relevanceLattice: CoverageLattice = { ...lattice, incoming: layers.map(() => []) };
  for (let index = 1; index < count; index++) {
    const current = layers[index],
      prior = layers[index - 1];
    const chosen = current.incoming[path[index - 1]][path[index]]!;
    const alternatives: Interval[][] = [];
    let plausible = 0,
      routeAmbiguous = false;
    for (let a = 0; a < prior.forward.length; a++)
      for (let b = 0; b < current.forward.length; b++) {
        const t = current.incoming[a][b];
        if (!t) continue;
        const total =
          prior.forward[a] +
          t.cost +
          current.observation.candidates[b].emissionCost +
          backward[index][b];
        if (total <= score + options.confidenceCostDelta + 1e-8) {
          plausible++;
          lattice.incoming[index].push({
            from: a,
            to: b,
            intervals: matureMotion[index]
              ? commonIntervals([
                  t.route.intervals,
                  ...t.tiedRoutes.map((route) => route.intervals),
                ])
              : [],
          });
          relevanceLattice.incoming[index].push({
            from: a,
            to: b,
            intervals: matureMotion[index]
              ? commonIntervals(
                  [t.route.intervals, ...t.tiedRoutes.map((route) => route.intervals)].map(
                    (route) => relevance.map(route),
                  ),
                )
              : [],
          });
          alternatives.push(t.route.intervals);
          if (t.tiedRoutes.length) {
            routeAmbiguous = true;
            alternatives.push(...t.tiedRoutes.map((route) => route.intervals));
          }
        }
      }
    const movementSupported = motion[index];
    const from = prior.observation.candidates[path[index - 1]],
      to = current.observation.candidates[path[index]];
    steps.push({
      fromFixIndex: prior.observation.fixIndex,
      toFixIndex: current.observation.fixIndex,
      from: { edgeId: from.edgeId, offsetM: from.offsetM },
      to: { edgeId: to.edgeId, offsetM: to.offsetM },
      intervals: chosen.route.intervals.map((i) => ({ ...i })),
      lengthM: chosen.route.lengthM,
      movementSupported,
      plausibleTransitions: plausible,
      routeAmbiguous,
      confidentIntervals: movementSupported ? commonIntervals(alternatives) : [],
      relevanceConfidentIntervals: movementSupported
        ? commonIntervals(alternatives.map((route) => relevance.map(route)))
        : [],
    });
  }
  const costed: CostedLattice = {
    startCosts: layers[0].observation.candidates.map((c) => c.emissionCost),
    layers: layers.map((layer, index) => ({
      fixIndex: layer.observation.fixIndex,
      positions: layer.observation.candidates.map((c) => ({
        edgeId: c.edgeId,
        offsetM: c.offsetM,
      })),
      incoming:
        index === 0
          ? []
          : layer.incoming.flatMap((values, from) =>
              values.flatMap((transition, to) =>
                transition
                  ? [
                      {
                        from,
                        to,
                        cost: transition.cost + layer.observation.candidates[to].emissionCost,
                        movementSupported: motion[index],
                        routes: [
                          transition.route.intervals,
                          ...transition.tiedRoutes.map((route) => route.intervals),
                        ],
                      },
                    ]
                  : [],
              ),
            ),
    })),
  };
  const directTrajectoryProof = trajectoryCoverage(lattice, graph.chunks, budget);
  return {
    startFixIndex: observations[0].fixIndex,
    endFixIndex: observations[count - 1].fixIndex,
    observations: count,
    score,
    positions: layers.map((layer, index) => {
      const c = layer.observation.candidates[path[index]];
      return { fixIndex: layer.observation.fixIndex, edgeId: c.edgeId, offsetM: c.offsetM };
    }),
    steps,
    trajectoryConfidence: directTrajectoryProof,
    relevanceTrajectoryConfidence: relevance.associations.length
      ? trajectoryCoverage(relevanceLattice, graph.chunks, budget)
      : directTrajectoryProof,
    avoidingWitnesses: witnessChunkIds.map((id) =>
      minimumAvoidingTrajectory(
        costed,
        graph.chunks[id - 1],
        score,
        options.confidenceCostDelta,
        witnessBudget,
      ),
    ),
  };
}
export function matchOffline(
  graph: GraphPackage,
  fixes: readonly Fix[],
  configuration: Partial<HmmOptions> = {},
  witnessChunkIds: readonly number[] = [],
  relevancePolicy?: ReviewedPathCoverage,
  coverageCutoffMs = Infinity,
): HmmResult {
  if (coverageCutoffMs !== Infinity && (!Number.isFinite(coverageCutoffMs) || coverageCutoffMs < 0))
    throw new Error('Invalid coverage cutoff');
  const options = checkOptions(configuration);
  const relevance = coverageRelevance(graph, relevancePolicy);
  if (
    witnessChunkIds.length > 16 ||
    new Set(witnessChunkIds).size !== witnessChunkIds.length ||
    witnessChunkIds.some((id) => !Number.isSafeInteger(id) || !graph.chunks[id - 1]?.required)
  )
    throw new Error('Invalid avoiding-witness chunk selection (maximum 16 required pieces)');
  const witnessBudget: WitnessBudget = { work: 0, maximum: options.maxWitnessWork };
  if (fixes.length > options.maxObservations)
    throw new Error(
      'Offline observation budget exceeded; split explicitly, never silently truncate',
    );
  const trajectoryBudget: TrajectoryBudget = {
    work: 0,
    atoms: 0,
    maxWork: options.maxTrajectoryWork,
    maxAtoms: options.maxTrajectoryAtoms,
  };
  const router = new OfflineRouter(graph, options.routingBudget),
    segments: HmmSegment[] = [],
    breaks: HmmResult['breaks'] = [];
  let layers: Layer[] = [],
    lastTimestamp = -Infinity,
    latticeArcs = 0;
  const finish = () => {
    if (layers.length)
      segments.push(
        decode(
          layers,
          options,
          graph,
          trajectoryBudget,
          witnessChunkIds,
          witnessBudget,
          relevance,
          coverageCutoffMs,
        ),
      );
    layers = [];
  };
  const reject = (fixIndex: number, reason: BreakReason) => {
    finish();
    breaks.push({ fixIndex, reason });
  };
  for (let fixIndex = 0; fixIndex < fixes.length; fixIndex++) {
    const fix = fixes[fixIndex];
    if (
      !Number.isFinite(fix.timestampMs) ||
      fix.timestampMs < 0 ||
      !Number.isFinite(fix.x) ||
      !Number.isFinite(fix.y)
    ) {
      reject(fixIndex, 'invalid-fix');
      continue;
    }
    if (fix.timestampMs <= lastTimestamp) {
      breaks.push({ fixIndex, reason: 'stale' });
      continue;
    }
    const gap = fix.timestampMs - lastTimestamp > options.maxGapMs;
    lastTimestamp = fix.timestampMs;
    if (fix.mocked) {
      reject(fixIndex, 'mocked');
      continue;
    }
    if (!Number.isFinite(fix.accuracyM) || fix.accuracyM <= 0 || fix.accuracyM > 20) {
      reject(fixIndex, 'poor-accuracy');
      continue;
    }
    const found = candidates(graph, fix, options);
    if (!found.length) {
      reject(fixIndex, 'no-candidate');
      continue;
    }
    if (found.length > options.maxCandidates) {
      reject(fixIndex, 'candidate-budget');
      continue;
    }
    const observation = { fix: { ...fix }, fixIndex, candidates: found };
    if (gap && layers.length) {
      finish();
      breaks.push({ fixIndex, reason: 'gap' });
    }
    if (!layers.length) {
      layers = [start(observation)];
      continue;
    }
    const previous = layers[layers.length - 1],
      observedDistance = distance(
        [fix.x, fix.y],
        [previous.observation.fix.x, previous.observation.fix.y],
      );
    const dt = (fix.timestampMs - previous.observation.fix.timestampMs) / 1000;
    const maximumM = Math.min(
      options.maxRouteM,
      options.maxSpeedMps * dt + 2 * (fix.accuracyM + previous.observation.fix.accuracyM) + 15,
    );
    latticeArcs += previous.observation.candidates.length * found.length;
    if (latticeArcs > options.maxLatticeArcs)
      throw new Error('Offline lattice arc budget exceeded; no partial match emitted');
    const incoming: (Transition | null)[][] = previous.observation.candidates.map(() =>
      found.map(() => null),
    );
    let exhausted = false;
    if (observedDistance <= maximumM)
      for (let a = 0; a < previous.forward.length && !exhausted; a++)
        for (let b = 0; b < found.length; b++) {
          if (!Number.isFinite(previous.forward[a])) continue;
          const route = router.between(previous.observation.candidates[a], found[b], maximumM);
          if (route.exhausted) {
            exhausted = true;
            break;
          }
          if (!route.route) continue;
          incoming[a][b] = {
            route: route.route,
            tiedRoutes: route.tiedRoutes,
            cost: Math.abs(route.route.lengthM - observedDistance) / options.transitionScaleM,
          };
        }
    if (exhausted) {
      reject(fixIndex, 'routing-budget');
      layers = [start(observation)];
      continue;
    }
    const forward = found.map(() => Infinity),
      backPointer = found.map(() => -1);
    for (let b = 0; b < found.length; b++)
      for (let a = 0; a < previous.forward.length; a++) {
        const t = incoming[a][b];
        if (!t) continue;
        const cost = previous.forward[a] + t.cost + found[b].emissionCost;
        if (cost < forward[b]) {
          forward[b] = cost;
          backPointer[b] = a;
        }
      }
    if (forward.every((cost) => !Number.isFinite(cost))) {
      reject(fixIndex, 'disconnected');
      layers = [start(observation)];
      continue;
    }
    layers.push({ observation, forward, backPointer, incoming });
  }
  finish();
  const bestIntervals = unionIntervals(
    segments.flatMap((segment) => segment.steps.flatMap((step) => step.intervals)),
  );
  const supportedIntervals = unionIntervals(
    segments.flatMap((segment) =>
      segment.steps.filter((step) => step.movementSupported).flatMap((step) => step.intervals),
    ),
  );
  const confidentIntervals = unionIntervals(
    segments.flatMap((segment) => segment.steps.flatMap((step) => step.confidentIntervals)),
  );
  const trajectoryConfidentIntervals = unionIntervals(
    segments.flatMap((segment) => segment.trajectoryConfidence.intervals),
  );
  const relevanceBestIntervals = relevance.map(bestIntervals);
  const relevanceSupportedIntervals = relevance.map(supportedIntervals);
  const relevanceConfidentIntervals = unionIntervals(
    segments.flatMap((segment) =>
      segment.steps.flatMap((step) => step.relevanceConfidentIntervals),
    ),
  );
  const relevanceTrajectoryIntervals = unionIntervals(
    segments.flatMap((segment) => segment.relevanceTrajectoryConfidence.intervals),
  );
  const mappedBestIntervals = relevance.mappedOnly(supportedIntervals);
  const overlap = (intervals: Interval[], chunk: GraphPackage['chunks'][number]) =>
    intervals
      .filter((i) => i.edgeId === chunk.edgeId)
      .reduce(
        (n, i) => n + Math.max(0, Math.min(i.endM, chunk.endM) - Math.max(i.startM, chunk.startM)),
        0,
      );
  const ids = (intervals: Interval[]) =>
    graph.chunks
      .filter(
        (chunk) =>
          chunk.required &&
          intervals
            .filter((i) => i.edgeId === chunk.edgeId)
            .reduce(
              (n, i) =>
                n + Math.max(0, Math.min(i.endM, chunk.endM) - Math.max(i.startM, chunk.startM)),
              0,
            ) +
            1e-8 >=
            0.9 * (chunk.endM - chunk.startM),
      )
      .map((chunk) => chunk.id);
  const length = (intervals: Interval[]) =>
    intervals
      .filter((i) => graph.edges[i.edgeId - 1].required)
      .reduce((n, i) => n + i.endM - i.startM, 0);
  return {
    algorithm: OFFLINE_HMM_VERSION,
    options,
    segments,
    breaks,
    bestRouteChunkIds: ids(bestIntervals),
    supportedChunkIds: ids(supportedIntervals),
    confidentChunkIds: ids(confidentIntervals),
    trajectoryConfidentChunkIds: ids(trajectoryConfidentIntervals),
    trajectoryConfidentIntervals,
    trajectoryConfidentLengthM: length(trajectoryConfidentIntervals),
    trajectoryPieceEvidence: graph.chunks
      .filter((chunk) => chunk.required)
      .map((chunk) => {
        const pieceLengthM = chunk.endM - chunk.startM;
        const lowerBoundCoveredM = trajectoryConfidentIntervals
          .filter((i) => i.edgeId === chunk.edgeId)
          .reduce(
            (sum, i) =>
              sum + Math.max(0, Math.min(i.endM, chunk.endM) - Math.max(i.startM, chunk.startM)),
            0,
          );
        return {
          chunkId: chunk.id,
          lowerBoundCoveredM,
          pieceLengthM,
          fraction: lowerBoundCoveredM / pieceLengthM,
          confident: lowerBoundCoveredM + 1e-8 >= 0.9 * pieceLengthM,
        };
      }),
    bestIntervals,
    supportedIntervals,
    confidentIntervals,
    bestLengthM: length(bestIntervals),
    supportedLengthM: length(supportedIntervals),
    confidentLengthM: length(confidentIntervals),
    unresolvedTransitions: segments.reduce(
      (n, s) =>
        n +
        s.steps.filter(
          (step) =>
            step.movementSupported && step.lengthM > 0 && step.confidentIntervals.length === 0,
        ).length,
      0,
    ),
    confidenceMeaning:
      'Intersection of route intervals on globally near-optimal transition arcs, within a configured negative-log-cost margin; not calibrated probability or independent truth',
    trajectoryConfidenceMeaning:
      'Guaranteed spatial traversal across every complete path in a conservative near-optimal-arc DAG; paths can traverse at different times. The DAG includes some higher-cost recombinations, so this is a lower bound, not calibrated probability or ground truth.',
    witnessChunkIds: [...witnessChunkIds],
    coveragePolicy: {
      policyId: relevance.policyId,
      policyFingerprint: relevance.policyFingerprint,
      associationIds: relevance.associations.map((a) => a.id),
      interpretation:
        'Visited roadway alignments, directly or through explicitly reviewed adjacent pathways. No house, mailbox or delivery completion tracking.',
    },
    relevanceBestIntervals,
    relevanceSupportedIntervals,
    relevanceConfidentIntervals,
    relevanceTrajectoryIntervals,
    relevanceBestChunkIds: ids(relevanceBestIntervals),
    relevanceSupportedChunkIds: ids(relevanceSupportedIntervals),
    relevanceTrajectoryConfidentChunkIds: ids(relevanceTrajectoryIntervals),
    relevancePieceEvidence: graph.chunks
      .filter((chunk) => chunk.required)
      .map((chunk) => ({
        chunkId: chunk.id,
        directCoveredM: overlap(trajectoryConfidentIntervals, chunk),
        relevantLowerBoundCoveredM: overlap(relevanceTrajectoryIntervals, chunk),
        mappedBestCoveredM: overlap(mappedBestIntervals, chunk),
        pieceLengthM: chunk.endM - chunk.startM,
        confident:
          overlap(relevanceTrajectoryIntervals, chunk) + 1e-8 >= 0.9 * (chunk.endM - chunk.startM),
      })),
    terminalPolicy:
      'Roadway-interval coverage only; no separate physical endpoint arrival gate, no endpoint-radius snapping, no postbox-visit claim',
    pilotGatePassed: false,
  };
}
