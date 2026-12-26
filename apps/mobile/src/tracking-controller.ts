import { emptyState, isLive } from './tracking-model.ts';
import type {
  DiagnosticFix,
  StateStore,
  TrackingPort,
  TrackingState,
  TrackingStatus,
} from './tracking-model.ts';
/** SDK registration is gone, but the local Stop write needs a retry. */
export class StopPersistenceError extends Error {}
export function stopFailureMessage(error: unknown) {
  return error instanceof StopPersistenceError
    ? 'Collection stopped. Final save needs a retry.'
    : 'Stop is not confirmed. Retry Stop or use Android app controls.';
}
/** Pure TypeScript orchestration; no React, Expo imports, network, tokens or raw coordinates. */
export class TrackingController {
  private commands: Promise<void> = Promise.resolve();
  private readonly store: StateStore;
  private readonly port: TrackingPort;
  private readonly lifecycle: StateStore;
  constructor(store: StateStore, port: TrackingPort, lifecycle = store) {
    this.store = store;
    this.port = port;
    this.lifecycle = lifecycle;
  }
  private serial<T>(action: () => Promise<T>): Promise<T> {
    const result = this.commands.then(action, action);
    this.commands = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
  async getStatus(): Promise<TrackingStatus> {
    const state = await this.lifecycle.read();
    const providerActive = await this.port.isRunning();
    return { ...state, providerActive };
  }
  startTracking(onStarting?: (state: TrackingState) => Promise<void>): Promise<TrackingStatus> {
    return this.serial(async () => {
      if (await this.port.isRunning())
        throw new Error('A location task is already registered. Stop/recover it first.');
      const state = await this.store.update((current) => {
        if (isLive(current.phase)) throw new Error('A tracking session is already active.');
        const sequence = current.sequence + 1;
        return {
          ...emptyState(sequence),
          phase: 'starting',
          sessionId: String(this.port.now()) + '-' + sequence,
          startedAtMs: this.port.now(),
        };
      });
      try {
        await onStarting?.(state);
        await this.port.start();
        await this.store.update((current) =>
          current.sessionId === state.sessionId && current.phase === 'starting'
            ? { ...current, phase: 'tracking' }
            : current,
        );
      } catch {
        await this.finishStop(state.sessionId, 'start-failed', 'interrupted');
        throw new Error(
          'Tracking could not start. Check precise location and start from the visible app.',
        );
      }
      return this.getStatus();
    });
  }
  stopTracking({ onlyIfActive = false } = {}): Promise<TrackingStatus> {
    return this.serial(async () => {
      const state = await this.lifecycle.read().catch(() => null);
      if (onlyIfActive && state && !isLive(state.phase)) {
        const running = await this.port.isRunning().catch(() => null);
        if (running === false) return { ...state, providerActive: false };
        // Recover an orphaned or unknown registration without treating an interrupted walk as complete.
        const stopped = await this.finishStop(
          state.sessionId,
          'orphan-location-task',
          'interrupted',
        );
        if (stopped.providerActive || isLive(stopped.phase))
          throw new Error('A different walk is active. Retry Stop.');
        return stopped;
      }
      const stopped = await this.finishStop(state?.sessionId ?? null, 'app-stop', 'stopped');
      if (stopped.providerActive || stopped.phase !== 'stopped')
        throw new Error('A different walk is active. Retry Stop.');
      return stopped;
    });
  }
  private async finishStop(
    sessionId: string | null,
    reason: string,
    phase: 'stopped' | 'interrupted',
  ): Promise<TrackingStatus> {
    let writeFailed = false;
    let saved: TrackingState | undefined;
    try {
      const barrier = await this.lifecycle.update((current) =>
        (sessionId === null || current.sessionId === sessionId) && current.phase !== 'stopped'
          ? { ...current, phase: 'stopping', reason }
          : current,
      );
      if (sessionId !== null && barrier.sessionId !== sessionId) return this.getStatus();
      sessionId = barrier.sessionId;
    } catch {
      writeFailed = true;
    }
    // Stop is attempted even when local persistence is unavailable. Never wait for a server.
    let stopFailed = false;
    try {
      await this.port.stop();
    } catch {
      stopFailed = true;
    }
    let providerActive = true;
    try {
      providerActive = await this.port.isRunning();
    } catch {
      /* Unknown is not a confirmed stop. */
    }
    if (!providerActive) stopFailed = false; // Duplicate unregister can reject after the first call succeeded.
    try {
      saved = await this.lifecycle.update((current) => {
        if (sessionId !== null && current.sessionId !== sessionId) return current;
        if (current.phase === 'stopped' && !providerActive) return current;
        return {
          ...current,
          phase: stopFailed || providerActive ? 'interrupted' : phase,
          reason: stopFailed || providerActive ? 'provider-stop-unconfirmed' : reason,
          stoppedAtMs: current.stoppedAtMs || this.port.now(),
        };
      });
    } catch {
      writeFailed = true;
    }
    if (stopFailed || providerActive)
      throw new Error('Collection stop is not confirmed. Retry Stop or use Android app controls.');
    if (writeFailed || !saved)
      throw new StopPersistenceError(
        'Collection stopped, but durable state could not be confirmed.',
      );
    return { ...saved, providerActive };
  }
  reconcileOnOpen(): Promise<TrackingStatus> {
    return this.serial(async () => {
      let state: TrackingState;
      try {
        state = await this.lifecycle.read();
      } catch {
        await this.port.stop().catch(() => undefined);
        throw new Error('Recovery attempted to stop location, but diagnostic state is unreadable.');
      }
      const running = await this.port.isRunning();
      if (state.phase === 'stopping')
        return this.finishStop(state.sessionId, 'unfinished-stop', 'stopped');
      if (isLive(state.phase) && !running)
        return this.finishStop(state.sessionId, 'location-task-ended', 'interrupted');
      if (!isLive(state.phase) && running)
        return this.finishStop(state.sessionId, 'orphan-location-task', 'interrupted');
      return { ...state, providerActive: running };
    });
  }
  ingest(fixes: readonly DiagnosticFix[]): Promise<void> {
    return this.serial(async () => {
      const before = await this.store.read();
      if (!isLive(before.phase) || before.phase === 'stopping') return;
      const now = this.port.now();
      await this.store.update((current) => {
        if (
          current.sessionId !== before.sessionId ||
          !['starting', 'tracking'].includes(current.phase)
        )
          return current;
        const next: TrackingState = { ...current, lastCallbackAtMs: now };
        for (const fix of fixes.slice(0, 512)) {
          if (
            !Number.isFinite(fix.timestamp) ||
            fix.timestamp < next.startedAtMs ||
            fix.timestamp <= next.lastFixAtMs ||
            fix.timestamp > now + 5_000
          ) {
            next.rejectedFixCount++;
            continue;
          }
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
        }
        return next;
      });
    });
  }
  taskFailed(expectedSessionId?: string): Promise<TrackingStatus> {
    return this.serial(() =>
      this.finishStop(expectedSessionId ?? null, 'location-task-error', 'interrupted'),
    );
  }
}
