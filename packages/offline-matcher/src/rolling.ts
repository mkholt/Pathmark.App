import { canonicalJson } from '../../graph-codec/src/index.ts';
import { sha256Text } from '../../graph-codec/src/sha256.ts';
import type { GraphPackage, Interval } from '../../graph-codec/src/types.ts';
import type { Fix } from '../../matcher/src/index.ts';
import { validateWalkBinding } from '../../matcher/src/checkpoint.ts';
import { coverageRelevance } from './coverage-relevance.ts';
import type { ReviewedPathCoverage } from './coverage-relevance.ts';
import { matchOffline, DEFAULT_HMM_OPTIONS } from './index.ts';
import type { HmmOptions, HmmResult } from './index.ts';
import { unionIntervals } from './intervals.ts';
export const ROLLING_HMM_VERSION = 'rolling-roadway-hmm-v1';
export interface RollingOptions {
  windowMs: number;
  lagMs: number;
  analysisIntervalMs: number;
  maxFixes: number;
  hmm: Partial<HmmOptions>;
}
export const DEFAULT_ROLLING_OPTIONS: Readonly<RollingOptions> = {
  windowMs: 180000,
  lagMs: 30000,
  analysisIntervalMs: 10000,
  maxFixes: 160,
  hmm: {
    maxObservations: 160,
    maxLatticeArcs: 160000,
    maxTrajectoryWork: 5000000,
    maxTrajectoryAtoms: 20000,
    maxMotionPairs: 200000,
  },
};
export type TailState = 'open' | 'pending' | 'complete' | 'lost' | 'abstained' | 'interrupted';
export interface RollingBinding {
  walkId: string;
  graphFingerprint: string;
  policyFingerprint: string;
  settingsFingerprint: string;
}
export interface RollingCheckpoint extends RollingBinding {
  schemaVersion: 2;
  algorithmVersion: typeof ROLLING_HMM_VERSION;
  confirmedIntervals: Interval[];
  confirmedChunkIds: number[];
  lastSeenTimestampMs: number | null;
  sealed: boolean;
  tailState: TailState;
  analyses: number;
  abstentions: number;
  continuityLosses: number;
}
function validateOptions(input: Partial<RollingOptions>): RollingOptions {
  const options = {
    ...DEFAULT_ROLLING_OPTIONS,
    ...input,
    hmm: { ...DEFAULT_ROLLING_OPTIONS.hmm, ...input.hmm },
  };
  if (
    ![options.windowMs, options.lagMs, options.analysisIntervalMs, options.maxFixes].every(
      (n) => Number.isSafeInteger(n) && n > 0,
    ) ||
    options.maxFixes < 8 ||
    options.maxFixes > 256 ||
    options.lagMs < 15000 ||
    options.windowMs < options.lagMs * 2 ||
    options.windowMs > 600000
  )
    throw new Error('Invalid bounded rolling HMM settings');
  options.hmm.maxObservations = options.maxFixes;
  return options;
}
export function rollingIdentity(
  graph: GraphPackage,
  policy?: ReviewedPathCoverage,
  options: Partial<RollingOptions> = {},
) {
  const settings = validateOptions(options),
    relevance = coverageRelevance(graph, policy);
  return {
    graphFingerprint: sha256Text(canonicalJson(graph)),
    policyFingerprint: relevance.policyFingerprint,
    settingsFingerprint: sha256Text(
      canonicalJson({
        algorithmVersion: ROLLING_HMM_VERSION,
        settings,
        hmmDefaults: DEFAULT_HMM_OPTIONS,
      }),
    ),
    settings,
  };
}
export function rollingChunkIds(graph: GraphPackage, intervals: readonly Interval[]): number[] {
  return graph.chunks
    .filter(
      (c) =>
        c.required &&
        intervals
          .filter((i) => i.edgeId === c.edgeId)
          .reduce(
            (n, i) => n + Math.max(0, Math.min(i.endM, c.endM) - Math.max(i.startM, c.startM)),
            0,
          ) +
          1e-8 >=
          0.9 * (c.endM - c.startM),
    )
    .map((c) => c.id);
}
export function validateRollingCheckpoint(
  graph: GraphPackage,
  binding: RollingBinding,
  value: unknown,
): RollingCheckpoint {
  validateWalkBinding(binding);
  if (!value || typeof value !== 'object') throw new Error('Missing rolling checkpoint');
  const c = value as RollingCheckpoint;
  if (
    !/^[a-f0-9]{64}$/.test(binding.policyFingerprint) ||
    !/^[a-f0-9]{64}$/.test(binding.settingsFingerprint) ||
    c.schemaVersion !== 2 ||
    c.algorithmVersion !== ROLLING_HMM_VERSION ||
    c.walkId !== binding.walkId ||
    c.graphFingerprint !== binding.graphFingerprint ||
    c.policyFingerprint !== binding.policyFingerprint ||
    c.settingsFingerprint !== binding.settingsFingerprint ||
    typeof c.sealed !== 'boolean' ||
    !['open', 'pending', 'complete', 'lost', 'abstained', 'interrupted'].includes(c.tailState) ||
    (c.sealed ? c.tailState === 'open' : c.tailState !== 'open') ||
    (c.lastSeenTimestampMs !== null &&
      (!Number.isFinite(c.lastSeenTimestampMs) || c.lastSeenTimestampMs < 0)) ||
    !Array.isArray(c.confirmedIntervals) ||
    !Array.isArray(c.confirmedChunkIds) ||
    ![c.analyses, c.abstentions, c.continuityLosses].every((n) => Number.isSafeInteger(n) && n >= 0)
  )
    throw new Error('Incompatible rolling checkpoint/binding');
  for (const i of c.confirmedIntervals) {
    const e = graph.edges[i?.edgeId - 1];
    if (
      !Number.isSafeInteger(i?.edgeId) ||
      !e?.required ||
      !Number.isFinite(i.startM) ||
      !Number.isFinite(i.endM) ||
      i.startM < 0 ||
      i.endM > e.lengthM ||
      i.endM - i.startM <= 1e-8
    )
      throw new Error('Invalid rolling confirmed interval');
  }
  const intervals = unionIntervals(c.confirmedIntervals),
    ids = rollingChunkIds(graph, intervals);
  const rebuilt: RollingCheckpoint = {
    schemaVersion: 2,
    algorithmVersion: ROLLING_HMM_VERSION,
    walkId: binding.walkId,
    graphFingerprint: binding.graphFingerprint,
    policyFingerprint: binding.policyFingerprint,
    settingsFingerprint: binding.settingsFingerprint,
    confirmedIntervals: intervals,
    confirmedChunkIds: ids,
    lastSeenTimestampMs: c.lastSeenTimestampMs,
    sealed: c.sealed,
    tailState: c.tailState,
    analyses: c.analyses,
    abstentions: c.abstentions,
    continuityLosses: c.continuityLosses,
  };
  if (intervals.length && c.lastSeenTimestampMs === null)
    throw new Error('Confirmed HMM state has no watermark');
  if (canonicalJson(rebuilt) !== canonicalJson(c))
    throw new Error('Noncanonical rolling checkpoint / unknown fields');
  return rebuilt;
}
/** Raw window/lattice/preview is volatile. Only mature route intervals and identity are durable. */
export class RollingMatcher {
  private graph: GraphPackage;
  private policy: ReviewedPathCoverage | undefined;
  private options: RollingOptions;
  readonly binding: RollingBinding;
  private fixes: Fix[] = [];
  private confirmed: Interval[] = [];
  private watermark: number | null = null;
  private lastAnalysis = -Infinity;
  private latest: HmmResult | null = null;
  private sealed = false;
  private tail: TailState = 'open';
  private analyses = 0;
  private abstentions = 0;
  private continuityLosses = 0;
  constructor(
    graph: GraphPackage,
    walkId: string,
    policy?: ReviewedPathCoverage,
    options: Partial<RollingOptions> = {},
  ) {
    const identity = rollingIdentity(graph, policy, options);
    this.graph = graph;
    this.policy = policy;
    this.options = identity.settings;
    this.binding = {
      walkId,
      graphFingerprint: identity.graphFingerprint,
      policyFingerprint: identity.policyFingerprint,
      settingsFingerprint: identity.settingsFingerprint,
    };
    validateWalkBinding(this.binding);
  }
  static restore(
    graph: GraphPackage,
    walkId: string,
    value: unknown,
    policy?: ReviewedPathCoverage,
    options: Partial<RollingOptions> = {},
  ): RollingMatcher {
    const m = new RollingMatcher(graph, walkId, policy, options),
      c = validateRollingCheckpoint(graph, m.binding, value);
    m.confirmed = c.confirmedIntervals.map((i) => ({ ...i }));
    m.watermark = c.lastSeenTimestampMs;
    m.sealed = c.sealed;
    m.tail = c.tailState;
    m.analyses = c.analyses;
    m.abstentions = c.abstentions;
    m.continuityLosses =
      c.continuityLosses + (c.sealed ? 0 : c.lastSeenTimestampMs === null ? 0 : 1);
    return m;
  }
  copy(): RollingMatcher {
    // Already-validated immutable graph/policy/settings identity is shared; only
    // mutable confirmed/window state is copied for speculative CAS processing.
    const m = Object.create(RollingMatcher.prototype) as RollingMatcher;
    Object.assign(m, {
      graph: this.graph,
      policy: this.policy,
      options: this.options,
      binding: this.binding,
      fixes: this.fixes.map((f) => ({ ...f })),
      confirmed: this.confirmed.map((i) => ({ ...i })),
      watermark: this.watermark,
      lastAnalysis: this.lastAnalysis,
      latest: this.latest,
      sealed: this.sealed,
      tail: this.tail,
      analyses: this.analyses,
      abstentions: this.abstentions,
      continuityLosses: this.continuityLosses,
    });
    return m;
  }
  ingest(fix: Fix): 'accepted' | 'stale' | 'invalid-fix' | 'mocked' | 'poor-accuracy' | 'gap' {
    if (this.sealed) throw new Error('Walk sealed; late HMM fixes rejected');
    if (!Number.isFinite(fix.timestampMs) || fix.timestampMs < 0) {
      this.interrupt();
      return 'invalid-fix';
    }
    if (this.watermark !== null && fix.timestampMs <= this.watermark) return 'stale';
    const gap =
      this.watermark !== null &&
      fix.timestampMs - this.watermark >
        (this.options.hmm.maxGapMs ?? DEFAULT_HMM_OPTIONS.maxGapMs);
    this.watermark = fix.timestampMs;
    if (!Number.isFinite(fix.x) || !Number.isFinite(fix.y)) {
      this.interrupt();
      return 'invalid-fix';
    }
    if (fix.mocked) {
      this.interrupt();
      return 'mocked';
    }
    if (!Number.isFinite(fix.accuracyM) || fix.accuracyM <= 0 || fix.accuracyM > 20) {
      this.interrupt();
      return 'poor-accuracy';
    }
    // Only a valid sampling gap closes an intact observed segment. Do not let
    // an invalid/mock/poor post-gap event promote the old unconfirmed tail.
    // The incoming fix is not in this analysis: continuity is cleared first.
    if (gap) this.clearContinuity(true);
    if (this.fixes.length >= this.options.maxFixes) {
      this.analyse(false);
      this.fixes.shift();
    }
    this.fixes.push({ ...fix });
    if (
      fix.timestampMs - this.lastAnalysis >= this.options.analysisIntervalMs ||
      this.fixes.length === this.options.maxFixes
    )
      this.analyse(false);
    while (
      this.fixes.length > 1 &&
      fix.timestampMs - this.fixes[0].timestampMs > this.options.windowMs
    )
      this.fixes.shift();
    return gap ? 'gap' : 'accepted';
  }
  private analyse(final: boolean): void {
    if (this.fixes.length < 2) return;
    this.analyses++;
    try {
      const now = this.fixes[this.fixes.length - 1].timestampMs;
      this.latest = matchOffline(
        this.graph,
        this.fixes,
        this.options.hmm,
        [],
        this.policy,
        final ? Infinity : Math.max(0, now - this.options.lagMs),
      );
      const intervals = this.latest.relevanceTrajectoryIntervals.filter(
        (i) => this.graph.edges[i.edgeId - 1].required,
      );
      this.confirmed = unionIntervals([...this.confirmed, ...intervals]);
      this.lastAnalysis = now;
    } catch {
      // Budget saturation or other analysis failure abstains; never use best route as a fallback.
      this.abstentions++;
      this.latest = null;
      this.lastAnalysis = this.watermark ?? 0;
    }
  }
  interrupt(): void {
    // No unconfirmed tail fill on a real interruption. Persisted mature progress survives.
    this.clearContinuity(false);
  }
  private clearContinuity(closeObservedSegment: boolean): void {
    // Segment closure uses the same ambiguity/motion/work-budget gates as Stop,
    // without sealing the walk or including any unobserved cross-gap route.
    this.analyse(closeObservedSegment);
    this.fixes = [];
    this.latest = null;
    this.lastAnalysis = -Infinity;
    this.continuityLosses++;
  }
  seal(finalizeTail = true): void {
    if (this.sealed) return;
    this.sealed = true;
    this.tail = finalizeTail ? 'pending' : 'interrupted';
    if (!finalizeTail) {
      this.fixes = [];
      this.latest = null;
    }
  }
  finalize(): void {
    if (!this.sealed) throw new Error('Unregister/Stop must precede HMM final reconciliation');
    if (this.tail !== 'pending') return;
    const before = this.abstentions;
    if (this.fixes.length) {
      this.analyse(true);
      this.tail = this.abstentions > before ? 'abstained' : 'complete';
    } else this.tail = this.watermark === null ? 'complete' : 'lost';
    this.fixes = [];
    this.latest = null;
  }
  tentativeChunkIds(): number[] {
    if (this.sealed || !this.latest?.relevanceSupportedChunkIds.length) return [];
    const confirmed = new Set(rollingChunkIds(this.graph, this.confirmed));
    return this.latest.relevanceSupportedChunkIds.filter((id) => !confirmed.has(id));
  }
  stats() {
    return {
      bufferedFixes: this.fixes.length,
      bufferDurationMs:
        this.fixes.length > 1
          ? this.fixes[this.fixes.length - 1].timestampMs - this.fixes[0].timestampMs
          : 0,
      analyses: this.analyses,
      abstentions: this.abstentions,
      tailState: this.tail,
    };
  }
  checkpoint(): RollingCheckpoint {
    return validateRollingCheckpoint(this.graph, this.binding, {
      schemaVersion: 2,
      algorithmVersion: ROLLING_HMM_VERSION,
      ...this.binding,
      confirmedIntervals: this.confirmed.map((i) => ({ ...i })),
      confirmedChunkIds: rollingChunkIds(this.graph, this.confirmed),
      lastSeenTimestampMs: this.watermark,
      sealed: this.sealed,
      tailState: this.tail,
      analyses: this.analyses,
      abstentions: this.abstentions,
      continuityLosses: this.continuityLosses,
    });
  }
}
