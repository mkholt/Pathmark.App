import type { CheckpointCodec } from '../../../../packages/offline-matcher/src/checkpoint-codec.ts';
import { initializeLifecycle, sealWalk } from './sql-lifecycle-store.ts';
import { emptyMatchDiagnostics, validateMatchDiagnostics } from './diagnostics.ts';
import type { MatchDiagnostics } from './diagnostics.ts';
import type { MatcherCheckpoint } from '../../../../packages/matcher/src/index.ts';
import type { MatcherBundle } from '../../../../packages/graph-codec/src/matcher-bundle.ts';
import { decodeState } from '../tracking-model.ts';
import type { TrackingState } from '../tracking-model.ts';
import type { WalkSnapshot, WalkStore } from './walk-model.ts';

export interface SqlConnection {
  execAsync(sql: string): Promise<void>;
  getFirstAsync<T>(sql: string, ...params: (string | number)[]): Promise<T | null>;
  runAsync(sql: string, ...params: (string | number)[]): Promise<{ changes: number }>;
}
export interface SqlDatabase extends SqlConnection {
  withExclusiveTransactionAsync(
    action: (connection: SqlConnection) => Promise<void>,
  ): Promise<void>;
}
const collecting = (state: TrackingState) => ['starting', 'tracking'].includes(state.phase);
const select = `SELECT d.revision,d.body,w.graph_fingerprint,w.body AS checkpoint_body,m.body AS match_diagnostics
  FROM diagnostic_state d LEFT JOIN matcher_walks w ON w.walk_id=json_extract(d.body,'$.sessionId')
  LEFT JOIN matcher_diagnostics m ON m.walk_id=w.walk_id WHERE d.id=1;`;
/** Shared SQL exercised with Node SQLite; the Expo adapter provides isolated SDK transactions. */
export class SqlWalkStore<
  C extends { sealed: boolean; lastSeenTimestampMs: number | null; walkId: string } =
    MatcherCheckpoint,
> implements WalkStore<C> {
  private database: SqlDatabase;
  private bundle: MatcherBundle;
  private codec: CheckpointCodec<C>;
  constructor(database: SqlDatabase, bundle: MatcherBundle, codec: CheckpointCodec<C>) {
    this.database = database;
    this.bundle = bundle;
    this.codec = codec;
  }
  private emptyCheckpoint(state: TrackingState): C {
    return this.codec.empty(state.sessionId, !collecting(state), state.lastFixAtMs || null);
  }
  async initialize(): Promise<void> {
    await this.database.execAsync(
      'PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;',
    );
    await this.database.withExclusiveTransactionAsync(async (tx) => {
      await tx.execAsync('PRAGMA busy_timeout=5000;');
      await initializeLifecycle(tx);
      await tx.execAsync(
        'CREATE TABLE IF NOT EXISTS matcher_walks (walk_id TEXT PRIMARY KEY,graph_fingerprint TEXT NOT NULL,body TEXT NOT NULL);',
      );
      await tx.execAsync(
        'CREATE TABLE IF NOT EXISTS matcher_diagnostics (walk_id TEXT PRIMARY KEY,body TEXT NOT NULL);',
      );
    });
  }
  async read(): Promise<TrackingState> {
    const row = await this.database.getFirstAsync<{ body: string }>(
      'SELECT body FROM diagnostic_state WHERE id=1;',
    );
    if (!row) throw new Error('Diagnostic state is missing');
    return decodeState(row.body);
  }
  private async snapshot(connection: SqlConnection): Promise<WalkSnapshot<C>> {
    const row = await connection.getFirstAsync<{
      revision: number;
      body: string;
      graph_fingerprint: string | null;
      checkpoint_body: string | null;
      match_diagnostics: string | null;
    }>(select);
    if (!row) throw new Error('Diagnostic state is missing');
    const state = decodeState(row.body);
    if (!state.sessionId)
      return { revision: row.revision, state, checkpoint: null, diagnostics: null };
    if (row.checkpoint_body === null) throw new Error('Walk matcher state is unavailable.');
    if (
      row.graph_fingerprint !== this.bundle.graphFingerprint &&
      !collecting(state) &&
      state.phase !== 'stopping'
    )
      return {
        revision: row.revision,
        state,
        checkpoint: null,
        diagnostics: null,
        archivedGraph: true,
      };
    if (row.graph_fingerprint !== this.bundle.graphFingerprint)
      throw new Error('Walk matcher graph/state is unavailable; explicit recovery is required.');
    const body: unknown = JSON.parse(row.checkpoint_body);
    if (!this.codec.compatible(body) && !collecting(state) && state.phase !== 'stopping')
      return {
        revision: row.revision,
        state,
        checkpoint: null,
        diagnostics: null,
        archivedGraph: true,
      };
    const checkpoint = this.codec.validate(state.sessionId, body);
    if (collecting(state) === checkpoint.sealed)
      throw new Error('Walk lifecycle and matcher barrier disagree');
    if (checkpoint.lastSeenTimestampMs !== (state.lastFixAtMs || null))
      throw new Error('Walk replay watermarks disagree');
    if (row.match_diagnostics === null) throw new Error('Matcher diagnostics are missing');
    const diagnostics = validateMatchDiagnostics(JSON.parse(row.match_diagnostics));
    return { revision: row.revision, state, checkpoint, diagnostics };
  }
  readWalk(): Promise<WalkSnapshot<C>> {
    return this.snapshot(this.database);
  }
  async update(change: (current: TrackingState) => TrackingState): Promise<TrackingState> {
    let result: TrackingState | undefined;
    await this.database.withExclusiveTransactionAsync(async (tx) => {
      await tx.execAsync('PRAGMA busy_timeout=5000;');
      // Acquire SQLite's writer lock before reading, avoiding deferred snapshot-upgrade races.
      await tx.runAsync('UPDATE diagnostic_state SET revision=revision WHERE id=1;');
      // Stop must be able to persist its lifecycle barrier even if matcher data is unreadable.
      const row = await tx.getFirstAsync<{ revision: number; body: string }>(
        'SELECT revision,body FROM diagnostic_state WHERE id=1;',
      );
      if (!row) throw new Error('Diagnostic state is missing');
      const current = decodeState(row.body),
        next = decodeState(JSON.stringify(change(current)));
      if (next.sessionId !== current.sessionId) {
        if (collecting(current) || current.phase === 'stopping' || next.phase !== 'starting')
          throw new Error('Invalid walk lifecycle transition');
        const state = this.emptyCheckpoint(next);
        await tx.runAsync(
          'INSERT INTO matcher_walks(walk_id,graph_fingerprint,body) VALUES(?,?,?);',
          next.sessionId,
          this.bundle.graphFingerprint,
          JSON.stringify(state),
        );
        await tx.runAsync(
          'INSERT INTO matcher_diagnostics(walk_id,body) VALUES(?,?);',
          next.sessionId,
          JSON.stringify(emptyMatchDiagnostics()),
        );
      } else if (next.sessionId && !collecting(next)) {
        await sealWalk(tx, next);
      } else if (next.sessionId) {
        const snapshot = await this.snapshot(tx);
        if (!snapshot.checkpoint || snapshot.checkpoint.sealed)
          throw new Error('Cannot resume a sealed walk');
        if (next.lastFixAtMs !== current.lastFixAtMs)
          throw new Error('Fixes must use the atomic matcher batch operation');
      }
      await tx.runAsync(
        'UPDATE diagnostic_state SET body=?,revision=revision+1 WHERE id=1 AND revision=?;',
        JSON.stringify(next),
        row.revision,
      );
      result = next;
    });
    if (!result) throw new Error('Walk update did not complete');
    return result;
  }
  async commitBatch(
    before: WalkSnapshot<C>,
    state: TrackingState,
    checkpoint: C,
    diagnostics: MatchDiagnostics = before.diagnostics ?? emptyMatchDiagnostics(),
  ): Promise<boolean> {
    let committed = false;
    await this.database.withExclusiveTransactionAsync(async (tx) => {
      await tx.execAsync('PRAGMA busy_timeout=5000;');
      // Acquire SQLite's writer lock before reading, avoiding deferred snapshot-upgrade races.
      await tx.runAsync('UPDATE diagnostic_state SET revision=revision WHERE id=1;');
      const row = await tx.getFirstAsync<{ revision: number; body: string }>(
        'SELECT revision,body FROM diagnostic_state WHERE id=1;',
      );
      if (!row) throw new Error('Diagnostic state is missing');
      const current = decodeState(row.body);
      if (
        row.revision !== before.revision ||
        current.sessionId !== before.state.sessionId ||
        !collecting(current)
      )
        return;
      const next = decodeState(JSON.stringify(state));
      if (
        next.sessionId !== current.sessionId ||
        next.phase !== current.phase ||
        next.startedAtMs !== current.startedAtMs ||
        next.sequence !== current.sequence
      )
        throw new Error('Matcher batch cannot change lifecycle');
      const validated = this.codec.validate(current.sessionId, checkpoint);
      if (validated.sealed || validated.lastSeenTimestampMs !== (next.lastFixAtMs || null))
        throw new Error('Invalid matcher batch barrier/watermark');
      const updated = await tx.runAsync(
        'UPDATE diagnostic_state SET body=?,revision=revision+1 WHERE id=1 AND revision=?;',
        JSON.stringify(next),
        before.revision,
      );
      if (updated.changes !== 1) return;
      const stored = await tx.runAsync(
        'UPDATE matcher_walks SET body=? WHERE walk_id=? AND graph_fingerprint=?;',
        JSON.stringify(validated),
        current.sessionId,
        this.bundle.graphFingerprint,
      );
      if (stored.changes !== 1) throw new Error('Matcher row vanished; batch rolled back');
      const diagnosticUpdate = await tx.runAsync(
        'UPDATE matcher_diagnostics SET body=? WHERE walk_id=?;',
        JSON.stringify(validateMatchDiagnostics(diagnostics)),
        current.sessionId,
      );
      if (diagnosticUpdate.changes !== 1)
        throw new Error('Matcher diagnostics vanished; batch rolled back');
      committed = true;
    });
    return committed;
  }
  async commitTail(before: WalkSnapshot<C>, checkpoint: C): Promise<boolean> {
    let committed = false;
    await this.database.withExclusiveTransactionAsync(async (tx) => {
      await tx.execAsync('PRAGMA busy_timeout=5000;');
      await tx.runAsync('UPDATE diagnostic_state SET revision=revision WHERE id=1;');
      const row = await tx.getFirstAsync<{ revision: number; body: string }>(
        'SELECT revision,body FROM diagnostic_state WHERE id=1;',
      );
      if (!row) throw new Error('Diagnostic state missing');
      const current = decodeState(row.body);
      if (
        row.revision !== before.revision ||
        current.sessionId !== before.state.sessionId ||
        current.phase !== 'stopped'
      )
        return;
      const authoritative = await this.snapshot(tx);
      const prior = authoritative.checkpoint as C & {
        tailState?: string;
        confirmedIntervals?: { edgeId: number; startM: number; endM: number }[];
      };
      const proposed = checkpoint as C & {
        tailState?: string;
        confirmedIntervals?: { edgeId: number; startM: number; endM: number }[];
      };
      if (
        !prior ||
        prior.tailState !== 'pending' ||
        !['complete', 'lost', 'abstained'].includes(proposed.tailState ?? '')
      )
        return;
      for (const interval of prior.confirmedIntervals ?? []) {
        const length = (proposed.confirmedIntervals ?? [])
          .filter((i) => i.edgeId === interval.edgeId)
          .reduce(
            (n, i) =>
              n +
              Math.max(0, Math.min(i.endM, interval.endM) - Math.max(i.startM, interval.startM)),
            0,
          );
        if (length + 1e-8 < interval.endM - interval.startM)
          throw new Error('Tail cannot remove confirmed traversal');
      }
      const validated = this.codec.validate(current.sessionId, checkpoint);
      if (!validated.sealed || validated.lastSeenTimestampMs !== (current.lastFixAtMs || null))
        throw new Error('Invalid final-tail barrier/watermark');
      const result = await tx.runAsync(
        'UPDATE matcher_walks SET body=? WHERE walk_id=? AND graph_fingerprint=?;',
        JSON.stringify(validated),
        current.sessionId,
        this.bundle.graphFingerprint,
      );
      if (result.changes !== 1) throw new Error('Tail matcher row missing');
      await tx.runAsync(
        'UPDATE diagnostic_state SET revision=revision+1 WHERE id=1 AND revision=?;',
        row.revision,
      );
      committed = true;
    });
    return committed;
  }
}
