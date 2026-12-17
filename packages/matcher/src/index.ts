import { TerminalApproach, TERMINAL_EVIDENCE_WINDOW_MS } from './terminal-approach.ts';
import type { TerminalTouch } from './terminal-approach.ts';
import { canonicalJson } from '../../graph-codec/src/index.ts';
import { distance, pointAt, projectCandidates } from '../../graph-codec/src/geometry.ts';
import type { GraphPackage, Interval, Point } from '../../graph-codec/src/types.ts';
import { routesBetween } from './routes.ts';
import { confirmedChunkIds, validateMatcherCheckpoint, validateWalkBinding } from './checkpoint.ts';
import type { MatcherCheckpoint, WalkBinding } from './checkpoint.ts';
export type { MatcherCheckpoint, WalkBinding } from './checkpoint.ts';
import type { Position, Route } from './routes.ts';
export interface Fix {
  x: number;
  y: number;
  accuracyM: number;
  timestampMs: number;
  mocked?: boolean;
}
export type Reason =
  | 'poor-accuracy'
  | 'stale'
  | 'gap'
  | 'no-candidate'
  | 'ambiguous'
  | 'impossible-transition'
  | 'stationary'
  | 'search-budget'
  | 'mocked'
  | 'invalid-fix';
export interface Result {
  confirmedChunkIds: number[];
  newChunkIds: number[];
  confirmedIntervals: Interval[];
  tentativeFixes: number;
  rejection: Reason | null;
}
interface Anchor {
  fix: Fix;
  position: Position;
  tangent: Point;
}
interface Choice {
  position: Position;
  tangent: Point;
  score: number;
  route: Route | null;
}
export class Matcher {
  private graph: GraphPackage;
  private anchor: Anchor | null = null;
  private tentative: Route[] = [];
  private intervals = new Map<number, [number, number][]>();
  private arrivals = new Set<string>();
  private covered = new Set<number>();
  private lastSeen = -Infinity;
  private stopped = false;
  private binding: WalkBinding | undefined;
  private hypotheses: Matcher[] = [];
  private forks: Matcher[] = [];
  private branchWorker = false;
  private scoreStationaryPosition = false;
  private stationaryPositionScore = 0;
  private pathScore = 0;
  private hypothesisStartedAt = 0;
  private terminalApproach = new TerminalApproach();
  private terminalTouch: TerminalTouch | null = null;
  constructor(graph: GraphPackage, binding?: WalkBinding) {
    this.graph = graph;
    if (binding) {
      validateWalkBinding(binding);
      this.binding = { ...binding };
    }
  }
  private clear() {
    this.anchor = null;
    this.tentative = [];
    this.hypotheses = [];
    this.forks = [];
    this.scoreStationaryPosition = false;
    this.stationaryPositionScore = 0;
    this.terminalApproach.reset();
    this.terminalTouch = null;
  }
  private result(rejection: Reason | null, newChunkIds: number[] = []): Result {
    return {
      confirmedChunkIds: [...this.covered].sort((a, b) => a - b),
      newChunkIds,
      confirmedIntervals: [...this.intervals].flatMap(([edgeId, list]) =>
        list.map(([startM, endM]) => ({ edgeId, startM, endM })),
      ),
      tentativeFixes: this.anchor ? this.tentative.length + 1 : 0,
      rejection,
    };
  }
  ingest(fix: Fix): Result {
    if (this.stopped) throw new Error('Walk stopped; create a new matcher for a new walk');
    const fresh =
      Number.isFinite(fix.timestampMs) && fix.timestampMs >= 0 && fix.timestampMs > this.lastSeen;
    if (fresh) {
      // A held position uses only the latest observation, not repeated votes from
      // correlated stationary samples. Remove that temporary score before updating.
      this.pathScore -= this.stationaryPositionScore;
      this.stationaryPositionScore = 0;
      const usable =
        Number.isFinite(fix.x) &&
        Number.isFinite(fix.y) &&
        !fix.mocked &&
        Number.isFinite(fix.accuracyM) &&
        fix.accuracyM > 0 &&
        fix.accuracyM <= 10;
      const gap = fix.timestampMs - this.lastSeen > 30000;
      if (
        this.terminalTouch &&
        (!usable ||
          gap ||
          fix.timestampMs - this.terminalTouch.timestampMs > TERMINAL_EVIDENCE_WINDOW_MS)
      )
        this.terminalTouch = null;
      if (!this.branchWorker) {
        if (!usable || gap) this.terminalApproach.reset();
        const touch = usable ? this.terminalApproach.observe(this.graph, fix) : null;
        if (touch && !this.arrivals.has(touch.edgeId + ':' + touch.endpoint)) {
          if (this.anchor?.position.edgeId !== touch.edgeId || this.hypotheses.length) {
            // Start local roadway continuity at the observed endpoint; do not bridge
            // from the previous/disconnected context path or promote its tentative tail.
            this.clear();
            this.terminalTouch = touch;
            this.anchor = {
              fix: { ...fix },
              position: { edgeId: touch.edgeId, offsetM: touch.offsetM },
              tangent: touch.tangent,
            };
            this.lastSeen = fix.timestampMs;
            this.pathScore = 0;
            return this.result(null);
          }
          this.terminalTouch = touch;
        }
      }
    }
    return this.ingestLocation(fix);
  }
  private ingestLocation(fix: Fix): Result {
    if (this.stopped) throw new Error('Walk stopped; create a new matcher for a new walk');
    if (!Number.isFinite(fix.timestampMs) || fix.timestampMs < 0) {
      this.clear();
      return this.result('invalid-fix');
    }
    if (
      this.hypotheses.length &&
      fix.timestampMs > this.lastSeen &&
      Number.isFinite(fix.x) &&
      Number.isFinite(fix.y) &&
      !fix.mocked &&
      fix.accuracyM > 0 &&
      fix.accuracyM <= 20
    ) {
      return this.advanceHypotheses(fix);
    }
    if (fix.timestampMs <= this.lastSeen) return this.result('stale');
    this.lastSeen = fix.timestampMs;
    if (!Number.isFinite(fix.x) || !Number.isFinite(fix.y)) {
      this.clear();
      return this.result('invalid-fix');
    }
    const gap = this.anchor !== null && fix.timestampMs - this.anchor.fix.timestampMs > 30_000;
    if (gap) this.clear();
    if (fix.mocked) {
      this.clear();
      return this.result('mocked');
    }
    if (!Number.isFinite(fix.accuracyM) || fix.accuracyM <= 0 || fix.accuracyM > 20) {
      if (this.hypotheses.length) this.clear();
      return this.result('poor-accuracy');
    }
    const p: Point = [fix.x, fix.y],
      radius = Math.min(50, Math.max(2 * fix.accuracyM, 30)),
      sigma = Math.max(fix.accuracyM, 5);
    const candidates = this.graph.edges
      .flatMap((edge) =>
        projectCandidates(edge.geometry, p).map((projection) => ({ edge, projection })),
      )
      .filter((c) => c.projection.distanceM <= radius)
      .sort((a, b) => a.projection.distanceM - b.projection.distanceM || a.edge.id - b.edge.id);
    if (!candidates.length) {
      this.clear();
      return this.result('no-candidate');
    }
    // Never silently truncate plausible candidates into a confident answer.
    if (candidates.length > 8) {
      this.clear();
      return this.result('search-budget');
    }
    const previous = this.anchor,
      choices: Choice[] = [];
    const displacement = previous ? distance([previous.fix.x, previous.fix.y], p) : 0;
    const approachingTerminal =
      previous &&
      candidates.some(({ edge, projection: q }) => {
        if (edge.id !== previous.position.edgeId || displacement < 2) return false;
        const tolerance = Math.min(2, edge.lengthM * 0.1);
        return (
          (edge.startKind === 'dead-end' &&
            edge.backwardAllowed &&
            q.offsetM <= tolerance &&
            q.offsetM < previous.position.offsetM) ||
          (edge.endKind === 'dead-end' &&
            edge.forwardAllowed &&
            edge.lengthM - q.offsetM <= tolerance &&
            q.offsetM > previous.position.offsetM)
        );
      });
    if (
      previous &&
      !approachingTerminal &&
      displacement < Math.max(3, Math.min(12, (previous.fix.accuracyM + fix.accuracyM) / 2))
    ) {
      if (this.branchWorker && this.scoreStationaryPosition) {
        // Small displacement is not traversal evidence, but it remains position
        // evidence. Score the branch's retained physical anchor so a wrong road
        // cannot keep a frozen score through every sub-threshold junction fix.
        // Never move the anchor, add intervals or confirm a stationary transition.
        const edge = this.graph.edges[previous.position.edgeId - 1];
        const anchorPoint = pointAt(edge.geometry, previous.position.offsetM);
        this.stationaryPositionScore = (distance(anchorPoint, p) / sigma) ** 2;
        this.pathScore += this.stationaryPositionScore;
      }
      return this.result('stationary');
    }
    for (const { edge, projection: q } of candidates) {
      const position = { edgeId: edge.id, offsetM: q.offsetM },
        emission = (q.distanceM / sigma) ** 2;
      if (!previous) {
        choices.push({ position, tangent: q.tangent, score: emission, route: null });
        continue;
      }
      const dt = (fix.timestampMs - previous.fix.timestampMs) / 1000;
      const limit = Math.min(200, 3 * dt + 2 * (previous.fix.accuracyM + fix.accuracyM) + 15);
      if (displacement > limit) continue;
      const search = routesBetween(this.graph, previous.position, position, limit);
      if (search.exhausted) {
        this.clear();
        return this.result('search-budget');
      }
      for (const route of search.routes) {
        // Endpoint out-and-back on a single edge is not observed travel. A real
        // reversal is represented by successive fixes whose offset direction changes.
        // Preserve genuine multi-edge alternatives/loops and all direction checks.
        if (
          previous.position.edgeId === position.edgeId &&
          route.intervals.length > 1 &&
          route.intervals.every((interval) => interval.edgeId === position.edgeId)
        )
          continue;
        let heading = 0;
        if (displacement >= 12 && previous.fix.accuracyM <= 10 && fix.accuracyM <= 10) {
          const movement: Point = [
            (fix.x - previous.fix.x) / displacement,
            (fix.y - previous.fix.y) / displacement,
          ];
          const final = route.intervals.at(-1),
            sign = final && final.endM < final.startM ? -1 : 1;
          heading =
            1 -
            Math.max(
              -1,
              Math.min(1, sign * (movement[0] * q.tangent[0] + movement[1] * q.tangent[1])),
            );
        }
        choices.push({
          position,
          tangent: q.tangent,
          route,
          score:
            emission +
            0.5 * heading +
            Math.abs(route.lengthM - displacement) /
              Math.max(10, previous.fix.accuracyM + fix.accuracyM) -
            (edge.id === previous.position.edgeId ? 0.25 : 0),
        });
      }
    }
    choices.sort((a, b) => a.score - b.score || a.position.edgeId - b.position.edgeId);
    if (!choices.length) {
      this.clear();
      return this.result('impossible-transition');
    }
    if (choices.length > 1 && choices[1].score - choices[0].score < 1) {
      const plausible = choices.filter((choice) => choice.score - choices[0].score < 1);
      if (plausible.length > 16) {
        this.clear();
        return this.result('search-budget');
      }
      const branches = plausible.map((choice) => {
        const branch = this.copyBranch();
        branch.applyChoice(fix, choice, gap);
        return branch;
      });
      if (this.branchWorker) this.forks = branches;
      else {
        this.hypotheses = branches;
        this.hypothesisStartedAt = fix.timestampMs;
      }
      return this.result('ambiguous');
    }
    return this.applyChoice(fix, choices[0], gap);
  }
  private applyChoice(fix: Fix, best: Choice, gap: boolean): Result {
    this.pathScore += best.score;
    this.anchor = { fix: { ...fix }, position: best.position, tangent: best.tangent };
    if (best.route) this.tentative.push(best.route);
    const newly: number[] = [];
    // Lag one full transition: three unambiguous moving fixes before the first commit.
    if (this.tentative.length >= 2) {
      const confirmed = this.tentative.shift()!;
      for (const interval of confirmed.intervals) this.commit(interval);
      const ids = confirmedChunkIds(
        this.graph,
        this.result(null).confirmedIntervals,
        this.arrivals,
      );
      for (const id of ids) {
        if (!this.covered.has(id)) newly.push(id);
        this.covered.add(id);
      }
    }
    return this.result(gap ? 'gap' : null, newly);
  }
  private copyBranch(): Matcher {
    const branch = new Matcher(this.graph, this.binding);
    branch.branchWorker = true;
    branch.scoreStationaryPosition = this.scoreStationaryPosition;
    branch.stationaryPositionScore = this.stationaryPositionScore;
    branch.anchor = this.anchor
      ? {
          fix: { ...this.anchor.fix },
          position: { ...this.anchor.position },
          tangent: [...this.anchor.tangent] as Point,
        }
      : null;
    branch.tentative = this.tentative.map((route) => ({
      lengthM: route.lengthM,
      intervals: route.intervals.map((interval) => ({ ...interval })),
    }));
    branch.intervals = new Map(
      [...this.intervals].map(([id, list]) => [
        id,
        list.map(([a, b]) => [a, b] as [number, number]),
      ]),
    );
    branch.arrivals = new Set(this.arrivals);
    branch.covered = new Set(this.covered);
    branch.lastSeen = this.lastSeen;
    branch.pathScore = this.pathScore;
    branch.terminalTouch = this.terminalTouch ? { ...this.terminalTouch } : null;
    return branch;
  }
  private advanceHypotheses(fix: Fix): Result {
    this.lastSeen = fix.timestampMs;
    if (fix.timestampMs - this.hypothesisStartedAt > 10000) {
      this.clear();
      return this.result('ambiguous');
    }
    const competingEdges =
      new Set(this.hypotheses.map((branch) => branch.anchor?.position.edgeId)).size > 1;
    let branches: Matcher[] = [];
    for (const branch of this.hypotheses) {
      branch.scoreStationaryPosition = competingEdges;
      branch.forks = [];
      const result = branch.ingest(fix);
      if (result.rejection === 'search-budget' || result.rejection === 'gap') {
        this.clear();
        return this.result(result.rejection);
      }
      if (branch.forks.length) branches.push(...branch.forks);
      else if (result.rejection === null || result.rejection === 'stationary')
        branches.push(branch);
    }
    const unique = new Map<string, Matcher>();
    for (const branch of branches) {
      const key = canonicalJson({
        anchor: branch.anchor?.position,
        tentative: branch.tentative,
        intervals: [...branch.intervals],
        arrivals: [...branch.arrivals].sort(),
        covered: [...branch.covered].sort(),
      });
      const existing = unique.get(key);
      if (!existing || branch.pathScore < existing.pathScore) unique.set(key, branch);
    }
    branches = [...unique.values()];
    if (!branches.length || branches.length > 16) {
      this.clear();
      return this.result(branches.length ? 'search-budget' : 'impossible-transition');
    }
    branches.sort((a, b) => a.pathScore - b.pathScore);
    if (branches.length === 1 || branches[1].pathScore - branches[0].pathScore >= 1) {
      const best = branches[0],
        newly = [...best.covered].filter((id) => !this.covered.has(id));
      this.anchor = best.anchor;
      this.tentative = best.tentative;
      this.intervals = best.intervals;
      this.arrivals = best.arrivals;
      this.terminalTouch = best.terminalTouch;
      this.covered = best.covered;
      this.hypotheses = [];
      // Scores apply only within the bounded unresolved window.
      this.pathScore = 0;
      return this.result(
        null,
        newly.sort((a, b) => a - b),
      );
    }
    // Only intervals and arrivals supported by every remaining hypothesis can
    // become durable while the route is unresolved. Never paint their union.
    let common = new Map(
      [...branches[0].intervals].map(([id, list]) => [
        id,
        list.map(([a, b]) => [a, b] as [number, number]),
      ]),
    );
    for (const branch of branches.slice(1)) {
      const next = new Map<number, [number, number][]>();
      for (const [id, list] of common) {
        const intersections: [number, number][] = [];
        for (const [a, b] of list)
          for (const [c, d] of branch.intervals.get(id) ?? []) {
            const start = Math.max(a, c),
              end = Math.min(b, d);
            if (end - start > 1e-8) intersections.push([start, end]);
          }
        if (intersections.length) next.set(id, intersections);
      }
      common = next;
    }
    this.intervals = common;
    this.arrivals = new Set(
      [...branches[0].arrivals].filter((key) =>
        branches.every((branch) => branch.arrivals.has(key)),
      ),
    );
    const ids = confirmedChunkIds(this.graph, this.result(null).confirmedIntervals, this.arrivals);
    const newly = ids.filter((id) => !this.covered.has(id));
    this.covered = new Set(ids);
    this.hypotheses = branches;
    return this.result('ambiguous', newly);
  }
  private commit(interval: Interval) {
    let a = Math.min(interval.startM, interval.endM),
      b = Math.max(interval.startM, interval.endM);
    if (b - a < 1e-8) return;
    const edge = this.graph.edges[interval.edgeId - 1];
    const touch = this.terminalTouch;
    if (
      touch &&
      touch.edgeId === interval.edgeId &&
      this.lastSeen - touch.timestampMs <= TERMINAL_EVIDENCE_WINDOW_MS &&
      Math.abs(interval.startM - touch.offsetM) <= 1e-6 &&
      (touch.endpoint === 'start'
        ? interval.endM - interval.startM >= 2
        : interval.startM - interval.endM >= 2)
    ) {
      // The endpoint observation was supported by a coherent approach and now by
      // the normal confirmation lag on this roadway. Arrival is not inferred from
      // departure alone or from a route through an unmapped connector.
      this.arrivals.add(edge.id + ':' + touch.endpoint);
      if (touch.endpoint === 'start') a = 0;
      else b = edge.lengthM;
      this.terminalTouch = null;
    }
    // Confirmed directional arrival permits at most 2 m map-endpoint uncertainty; never a full accuracy-radius fill.
    if (
      interval.endM > interval.startM &&
      edge.lengthM - interval.endM <= Math.min(2, edge.lengthM * 0.1)
    ) {
      this.arrivals.add(edge.id + ':end');
      if (edge.endKind === 'dead-end') b = edge.lengthM;
    }
    if (interval.endM < interval.startM && interval.endM <= Math.min(2, edge.lengthM * 0.1)) {
      this.arrivals.add(edge.id + ':start');
      if (edge.startKind === 'dead-end') a = 0;
    }
    const list = [...(this.intervals.get(interval.edgeId) ?? []), [a, b] as [number, number]].sort(
      (x, y) => x[0] - y[0],
    );
    const merged: [number, number][] = [];
    for (const item of list) {
      const tail = merged.at(-1);
      if (tail && item[0] <= tail[1] + 1e-8) tail[1] = Math.max(tail[1], item[1]);
      else merged.push([...item]);
    }
    this.intervals.set(interval.edgeId, merged);
  }
  /** Volatile IDs only, never persisted or treated as confirmations. */
  tentativeChunkIds(): number[] {
    if (this.stopped) return [];
    const intervals = this.tentative.flatMap((route) => route.intervals);
    return this.graph.chunks
      .filter(
        (chunk) =>
          chunk.required &&
          !this.covered.has(chunk.id) &&
          intervals.some(
            (interval) =>
              interval.edgeId === chunk.edgeId &&
              Math.min(Math.max(interval.startM, interval.endM), chunk.endM) -
                Math.max(Math.min(interval.startM, interval.endM), chunk.startM) >
                1e-8,
          ),
      )
      .map((chunk) => chunk.id);
  }
  /** Persistence adapter supplies a trusted bundled graph identity and a local opaque walk ID. */
  checkpoint(binding: WalkBinding): MatcherCheckpoint {
    validateWalkBinding(binding);
    if (
      this.binding &&
      (this.binding.walkId !== binding.walkId ||
        this.binding.graphFingerprint !== binding.graphFingerprint)
    )
      throw new Error('Cannot rebind matcher progress to a different walk/graph');
    this.binding = { ...binding };
    const confirmedIntervals = this.result(null)
      .confirmedIntervals.filter((interval) => this.graph.edges[interval.edgeId - 1].required)
      .sort((a, b) => a.edgeId - b.edgeId || a.startM - b.startM);
    const terminalArrivals: MatcherCheckpoint['terminalArrivals'] = [];
    for (const edge of this.graph.edges) {
      if (!edge.required) continue;
      for (const endpoint of ['start', 'end'] as const) {
        if (
          (endpoint === 'start' ? edge.startKind : edge.endKind) === 'dead-end' &&
          this.arrivals.has(edge.id + ':' + endpoint)
        )
          terminalArrivals.push({ edgeId: edge.id, endpoint });
      }
    }
    terminalArrivals.sort((a, b) => a.edgeId - b.edgeId || a.endpoint.localeCompare(b.endpoint));
    return validateMatcherCheckpoint(this.graph, binding, {
      schemaVersion: 1,
      algorithmVersion: 'm0-greedy-v1',
      ...binding,
      confirmedIntervals,
      terminalArrivals,
      confirmedChunkIds: [...this.covered].sort((a, b) => a - b),
      lastSeenTimestampMs: Number.isFinite(this.lastSeen) ? this.lastSeen : null,
      sealed: this.stopped,
    });
  }
  /** Restore confirmed progress, but deliberately do not recreate tentative continuity. */
  static restore(graph: GraphPackage, binding: WalkBinding, value: unknown): Matcher {
    const state = validateMatcherCheckpoint(graph, binding, value),
      matcher = new Matcher(graph, binding);
    for (const interval of state.confirmedIntervals) {
      const list = matcher.intervals.get(interval.edgeId) ?? [];
      list.push([interval.startM, interval.endM]);
      matcher.intervals.set(interval.edgeId, list);
    }
    matcher.arrivals = new Set(
      state.terminalArrivals.map((arrival) => arrival.edgeId + ':' + arrival.endpoint),
    );
    matcher.covered = new Set(state.confirmedChunkIds);
    matcher.lastSeen = state.lastSeenTimestampMs ?? -Infinity;
    matcher.stopped = state.sealed;
    return matcher;
  }
  stop(): Result {
    this.clear();
    this.stopped = true;
    return this.result(null);
  }
}
export function start(snapshot: GraphPackage): Matcher {
  return new Matcher(snapshot);
}
