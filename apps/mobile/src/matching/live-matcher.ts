import { validateMatchDiagnostics } from './diagnostics.ts';
import type { WalkSnapshot } from './walk-model.ts';
import { canonicalJson } from '../../../../packages/graph-codec/src/index.ts';
import type { MatcherBundle } from '../../../../packages/graph-codec/src/matcher-bundle.ts';
import { Matcher } from '../../../../packages/matcher/src/index.ts';
import type { Reason } from '../../../../packages/matcher/src/index.ts';
import { projectFix } from './project-fix.ts';
import type { IncomingFix } from './project-fix.ts';
import type { WalkStore } from './walk-model.ts';
/** Cache is an optimization only; confirmed state and Stop authority always come from SQLite. */
export class LiveMatcher {
  private commands: Promise<void> = Promise.resolve();
  private cache: { matcher: Matcher; persisted: string; walkId: string } | undefined;
  private store: WalkStore;
  private bundle: MatcherBundle;
  private now: () => number;
  constructor(store: WalkStore, bundle: MatcherBundle, now: () => number) {
    this.store = store;
    this.bundle = bundle;
    this.now = now;
  }
  ingest(fixes: readonly IncomingFix[], expectedWalkId?: string): Promise<void> {
    const task = this.commands.then(
      () => this.batch(fixes, expectedWalkId),
      () => this.batch(fixes, expectedWalkId),
    );
    this.commands = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }
  private async batch(fixes: readonly IncomingFix[], expectedWalkId?: string): Promise<void> {
    let walkId: string | undefined = expectedWalkId;
    let conflicts = 0;
    try {
      for (let attempt = 0; attempt < 12; attempt++) {
        if (expectedWalkId && (await this.store.read()).sessionId !== expectedWalkId) return;
        const before = await this.store.readWalk();
        walkId ??= before.state.sessionId;
        if (
          !['starting', 'tracking'].includes(before.state.phase) ||
          before.state.sessionId !== walkId ||
          !before.checkpoint ||
          !before.diagnostics ||
          before.checkpoint.sealed
        ) {
          this.cache = undefined;
          return;
        }
        const binding = { walkId, graphFingerprint: this.bundle.graphFingerprint };
        const persisted = canonicalJson(before.checkpoint);
        const warm = this.cache?.walkId === walkId && this.cache.persisted === persisted;
        const diagnostics = validateMatchDiagnostics(before.diagnostics);
        diagnostics.commitConflictCount += conflicts;
        if (!warm && before.checkpoint.lastSeenTimestampMs !== null)
          diagnostics.stateRestoreCount++;
        const matcher =
          this.cache?.walkId === walkId && this.cache.persisted === persisted
            ? this.cache.matcher
            : Matcher.restore(this.bundle.graph, binding, before.checkpoint);
        const next = { ...before.state, lastCallbackAtMs: this.now() };
        for (const fix of fixes.slice(0, 512)) {
          if (
            !Number.isFinite(fix.timestamp) ||
            fix.timestamp < next.startedAtMs ||
            fix.timestamp <= next.lastFixAtMs ||
            fix.timestamp > this.now() + 5000
          ) {
            next.rejectedFixCount++;
            continue;
          }
          const samplingGap = next.lastFixAtMs ? fix.timestamp - next.lastFixAtMs : 0;
          if (samplingGap > 30000) {
            diagnostics.samplingGapCount++;
            diagnostics.longestSamplingGapMs = Math.max(
              diagnostics.longestSamplingGapMs,
              samplingGap,
            );
          }
          const result = matcher.ingest(projectFix(fix));
          diagnostics.processedFixCount++;
          diagnostics.lastRejection = result.rejection;
          if (result.rejection) diagnostics.rejectionCounts[result.rejection]++;
          next.fixCount++;
          if (fix.mocked) next.mockedFixCount++;
          if (
            !fix.mocked &&
            fix.accuracy !== null &&
            Number.isFinite(fix.accuracy) &&
            fix.accuracy > 0 &&
            fix.accuracy <= 20
          )
            next.goodFixCount++;
          next.lastFixAtMs = fix.timestamp;
          // Reasons are bounded enums, not raw fixes. Durable diagnostics can expose these later.
          this.lastRejection = result.rejection;
        }
        const checkpoint = matcher.checkpoint(binding);
        if (await this.store.commitBatch(before, next, checkpoint, diagnostics)) {
          this.cache = { matcher, persisted: canonicalJson(checkpoint), walkId };
          return;
        }
        // Never retain a speculative tail after another callback or Stop won the transaction.
        this.cache = undefined;
        conflicts++;
      }
      throw new Error('Matcher state is busy; batch not committed.');
    } catch (error) {
      this.cache = undefined;
      if (expectedWalkId && (await this.store.read()).sessionId !== expectedWalkId) return;
      throw error;
    }
  }
  tentativeChunkIds(snapshot: WalkSnapshot): number[] {
    if (
      !snapshot.checkpoint ||
      snapshot.checkpoint.sealed ||
      !['starting', 'tracking'].includes(snapshot.state.phase) ||
      this.cache?.walkId !== snapshot.state.sessionId ||
      this.cache.persisted !== canonicalJson(snapshot.checkpoint)
    )
      return [];
    return this.cache.matcher.tentativeChunkIds();
  }
  lastRejection: Reason | null = null;
}
