import { canonicalJson } from '../../../../packages/graph-codec/src/index.ts';
import {
  RollingMatcher,
  rollingIdentity,
  ROLLING_HMM_VERSION,
} from '../../../../packages/offline-matcher/src/rolling.ts';
import type {
  RollingCheckpoint,
  RollingOptions,
} from '../../../../packages/offline-matcher/src/rolling.ts';
import type { ReviewedPathCoverage } from '../../../../packages/offline-matcher/src/coverage-relevance.ts';
import type { MatcherBundle } from '../../../../packages/graph-codec/src/matcher-bundle.ts';
import type { IncomingFix } from './project-fix.ts';
import { projectFix } from './project-fix.ts';
import type { WalkSnapshot, WalkStore } from './walk-model.ts';
import type { TrackingStatus } from '../tracking-model.ts';
import type { MatchDiagnostics } from './diagnostics.ts';
export interface HmmWalkStore extends WalkStore<RollingCheckpoint> {
  commitTail(
    before: WalkSnapshot<RollingCheckpoint>,
    checkpoint: RollingCheckpoint,
  ): Promise<boolean>;
}
export interface HmmRuntimeMetrics {
  finalizing: boolean;
  lastAnalysisMs: number;
  maxAnalysisMs: number;
  finalizationFailed: boolean;
}
/** Headless-safe service. SQLite is authority; raw windows remain bounded/volatile. */
export class LiveHmmMatcher {
  private store: HmmWalkStore;
  private bundle: MatcherBundle;
  private policy: ReviewedPathCoverage;
  private options: Partial<RollingOptions>;
  private now: () => number;
  private queue: Promise<void> = Promise.resolve();
  private cache: { matcher: RollingMatcher; persisted: string; walkId: string } | undefined;
  private finalizeTimer: ReturnType<typeof setTimeout> | undefined;
  private finalizing = false;
  private finalizationFailed = false;
  private lastAnalysisMs = 0;
  private maxAnalysisMs = 0;
  readonly profile = ROLLING_HMM_VERSION;
  constructor(
    store: HmmWalkStore,
    bundle: MatcherBundle,
    policy: ReviewedPathCoverage,
    now: () => number,
    options: Partial<RollingOptions> = {},
  ) {
    this.store = store;
    this.bundle = bundle;
    this.policy = policy;
    this.now = now;
    this.options = options;
    if (rollingIdentity(bundle.graph, policy, options).graphFingerprint !== bundle.graphFingerprint)
      throw new Error('HMM bundle identity mismatch');
  }
  ingest(fixes: readonly IncomingFix[], expectedWalkId?: string): Promise<void> {
    const result = this.queue.then(
      () => this.batch(fixes, expectedWalkId),
      () => this.batch(fixes, expectedWalkId),
    );
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
  private async batch(fixes: readonly IncomingFix[], expectedWalkId?: string): Promise<void> {
    let walkId: string | undefined = expectedWalkId;
    try {
      for (let attempt = 0; attempt < 12; attempt++) {
        const before = await this.store.readWalk();
        walkId ??= before.state.sessionId;
        if (
          before.state.sessionId !== walkId ||
          !['starting', 'tracking'].includes(before.state.phase) ||
          !before.checkpoint ||
          before.checkpoint.sealed ||
          !before.diagnostics
        ) {
          // A late callback must not ingest or erase the valid stopped walk's
          // still-volatile final window. Finalization alone consumes that window.
          if (!(
            before.state.sessionId === this.cache?.walkId &&
            before.checkpoint?.sealed &&
            before.checkpoint.tailState === 'pending'
          ))
            this.cache = undefined;
          return;
        }
        const persisted = canonicalJson(before.checkpoint),
          warm = this.cache?.walkId === walkId && this.cache.persisted === persisted;
        const matcher = warm
          ? this.cache!.matcher.copy()
          : RollingMatcher.restore(
              this.bundle.graph,
              walkId,
              before.checkpoint,
              this.policy,
              this.options,
            );
        const diagnostics: MatchDiagnostics = {
          ...before.diagnostics,
          rejectionCounts: { ...before.diagnostics.rejectionCounts },
        };
        if (!warm && before.checkpoint.lastSeenTimestampMs !== null)
          diagnostics.stateRestoreCount++;
        diagnostics.commitConflictCount += attempt;
        const next = { ...before.state, lastCallbackAtMs: this.now() };
        const started = Date.now();
        for (const f of fixes.slice(0, 512)) {
          if (
            !Number.isFinite(f.timestamp) ||
            f.timestamp < next.startedAtMs ||
            f.timestamp <= next.lastFixAtMs ||
            f.timestamp > this.now() + 5000
          ) {
            next.rejectedFixCount++;
            continue;
          }
          if (next.lastFixAtMs && f.timestamp - next.lastFixAtMs > 30000) {
            diagnostics.samplingGapCount++;
            diagnostics.longestSamplingGapMs = Math.max(
              diagnostics.longestSamplingGapMs,
              f.timestamp - next.lastFixAtMs,
            );
          }
          const reason = matcher.ingest(projectFix(f, this.bundle.graph.metricSrid));
          diagnostics.processedFixCount++;
          diagnostics.lastRejection = reason === 'accepted' ? null : reason;
          if (reason !== 'accepted') diagnostics.rejectionCounts[reason]++;
          next.fixCount++;
          if (f.mocked) next.mockedFixCount++;
          if (
            !f.mocked &&
            f.accuracy !== null &&
            Number.isFinite(f.accuracy) &&
            f.accuracy > 0 &&
            f.accuracy <= 20
          )
            next.goodFixCount++;
          next.lastFixAtMs = f.timestamp;
        }
        this.lastAnalysisMs = Date.now() - started;
        this.maxAnalysisMs = Math.max(this.maxAnalysisMs, this.lastAnalysisMs);
        const checkpoint = matcher.checkpoint();
        if (await this.store.commitBatch(before, next, checkpoint, diagnostics)) {
          this.cache = { matcher, persisted: canonicalJson(checkpoint), walkId };
          return;
        }
        // Do not retain speculative intervals/tail from a callback that lost Stop/CAS.
        this.cache = undefined;
      }
      throw new Error('HMM state busy; callback not committed');
    } catch (error) {
      this.cache = undefined;
      throw error;
    }
  }
  tentativeChunkIds(snapshot: WalkSnapshot<RollingCheckpoint>): number[] {
    if (
      !snapshot.checkpoint ||
      snapshot.checkpoint.sealed ||
      this.cache?.walkId !== snapshot.state.sessionId ||
      this.cache.persisted !== canonicalJson(snapshot.checkpoint)
    )
      return [];
    return this.cache.matcher.tentativeChunkIds();
  }
  /** Invoke only after controller confirmed SDK unregistration. Never analyse in Stop's critical path. */
  scheduleFinalization(status: TrackingStatus): void {
    if (status.phase !== 'stopped' || status.providerActive) {
      if (status.phase === 'interrupted' || status.phase === 'inactive') this.cache = undefined;
      return;
    }
    if (this.finalizeTimer !== undefined || this.finalizing) return;
    const walkId = status.sessionId;
    this.finalizeTimer = setTimeout(() => {
      this.finalizeTimer = undefined;
      const result = this.queue.then(
        () => this.finalizeStopped(walkId),
        () => this.finalizeStopped(walkId),
      );
      this.queue = result.then(
        () => undefined,
        () => undefined,
      );
    }, 0);
  }
  async finalizeStopped(walkId: string): Promise<void> {
    this.finalizing = true;
    this.finalizationFailed = false;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const before = await this.store.readWalk();
        const c = before.checkpoint;
        if (
          before.state.sessionId !== walkId ||
          before.state.phase !== 'stopped' ||
          !c?.sealed ||
          c.tailState !== 'pending'
        )
          return;
        const expected = this.cache?.walkId === walkId ? this.cache.matcher.checkpoint() : null;
        const sameWindow =
          expected &&
          canonicalJson({ ...expected, sealed: true, tailState: 'pending' }) === canonicalJson(c);
        let matcher: RollingMatcher;
        if (sameWindow) {
          matcher = this.cache!.matcher.copy();
          matcher.seal();
        } else
          matcher = RollingMatcher.restore(this.bundle.graph, walkId, c, this.policy, this.options);
        matcher.finalize();
        if (await this.store.commitTail(before, matcher.checkpoint())) {
          this.cache = undefined;
          return;
        }
        this.cache = undefined;
      }
      // Exhausted CAS retries are also a failed write, not endless background work.
      // Do not surface an old walk's failure after another walk replaced it.
      const pending = await this.store.readWalk();
      this.finalizationFailed =
        pending.state.sessionId === walkId &&
        pending.state.phase === 'stopped' &&
        pending.checkpoint?.tailState === 'pending';
    } catch {
      // Keep pending visible and retain the original bounded window for an explicit
      // retry while this JS owner is alive. Process loss is still reported as lost.
      this.finalizationFailed = true;
    } finally {
      this.finalizing = false;
    }
  }
  discardVolatile(): void {
    this.cache = undefined;
  }
  metrics(): HmmRuntimeMetrics {
    return {
      finalizing: this.finalizing || this.finalizeTimer !== undefined,
      lastAnalysisMs: this.lastAnalysisMs,
      maxAnalysisMs: this.maxAnalysisMs,
      finalizationFailed: this.finalizationFailed,
    };
  }
}
