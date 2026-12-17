import { GPS_SCHEMA } from '../gps/store.ts';
import { decodeState, emptyState } from '../tracking-model.ts';
import { SHARED_COVERAGE_WARNING_SCHEMA } from '../shared-coverage-warning-store.ts';
import type { StateStore, TrackingState } from '../tracking-model.ts';
import type { SqlConnection, SqlDatabase } from './sql-walk-store.ts';

export async function initializeLifecycle(tx: SqlConnection) {
  await tx.execAsync(
    'CREATE TABLE IF NOT EXISTS diagnostic_state (id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL,body TEXT NOT NULL);',
  );
  await tx.runAsync(
    'INSERT OR IGNORE INTO diagnostic_state(id,revision,body) VALUES(1,0,?);',
    JSON.stringify(emptyState()),
  );
  await tx.execAsync(GPS_SCHEMA);
  await tx.execAsync(SHARED_COVERAGE_WARNING_SCHEMA);
}

export async function sealWalk(tx: SqlConnection, state: TrackingState) {
  await tx.runAsync('UPDATE gps_walks SET sealed=1 WHERE walk_id=?;', state.sessionId);
  // The Stop barrier does not require a graph, a decoded checkpoint, or a matcher migration.
  // Preserve corrupt evidence for recovery rather than rolling the lifecycle barrier back.
  const table = await tx.getFirstAsync(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='matcher_walks';",
  );
  if (!table) return;
  const explicit = state.reason === 'app-stop' || state.reason === 'unfinished-stop';
  await tx.runAsync(
    `UPDATE matcher_walks SET body=CASE
      WHEN json_extract(body,'$.algorithmVersion')='rolling-roadway-hmm-v1' THEN
        json_set(body,'$.sealed',json('true'),'$.tailState',CASE
          WHEN ?=1 AND json_extract(body,'$.tailState')='open' THEN 'pending'
          WHEN ?=0 AND json_extract(body,'$.tailState') IN ('open','pending') THEN 'interrupted'
          ELSE json_extract(body,'$.tailState') END)
      ELSE json_set(body,'$.sealed',json('true')) END
     WHERE walk_id=? AND json_valid(body);`,
    Number(explicit),
    Number(explicit),
    state.sessionId,
  );
}

export class SqlLifecycleStore implements StateStore {
  private database: SqlDatabase;
  constructor(database: SqlDatabase) {
    this.database = database;
  }
  async initialize() {
    await this.database.execAsync(
      'PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;',
    );
    await this.database.withExclusiveTransactionAsync(async (tx) => {
      await tx.execAsync('PRAGMA busy_timeout=5000;');
      await initializeLifecycle(tx);
    });
  }
  async read() {
    const row = await this.database.getFirstAsync<{ body: string }>(
      'SELECT body FROM diagnostic_state WHERE id=1;',
    );
    if (!row) throw new Error('Diagnostic state is missing');
    return decodeState(row.body);
  }
  async update(change: (current: TrackingState) => TrackingState) {
    let result: TrackingState | undefined;
    await this.database.withExclusiveTransactionAsync(async (tx) => {
      await tx.execAsync('PRAGMA busy_timeout=5000;');
      await tx.runAsync('UPDATE diagnostic_state SET revision=revision WHERE id=1;');
      const row = await tx.getFirstAsync<{ revision: number; body: string }>(
        'SELECT revision,body FROM diagnostic_state WHERE id=1;',
      );
      if (!row) throw new Error('Diagnostic state is missing');
      const current = decodeState(row.body);
      const proposed = change(current);
      if (proposed === current) {
        result = current;
        return;
      }
      const next = decodeState(JSON.stringify(proposed));
      if (
        next.sessionId !== current.sessionId ||
        !['stopping', 'stopped', 'interrupted'].includes(next.phase)
      )
        throw new Error('Invalid graph-independent walk transition');
      if (next.sessionId) await sealWalk(tx, next);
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
}
