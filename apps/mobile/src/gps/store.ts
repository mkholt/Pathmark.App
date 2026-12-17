import type { SqlConnection, SqlDatabase } from '../matching/sql-walk-store.ts';
import { decodeState } from '../tracking-model.ts';
import { gpsEvent, GPS_EVENT_LIMIT } from './model.ts';
import type { GpsRecording } from './model.ts';
export const GPS_SCHEMA = `CREATE TABLE IF NOT EXISTS gps_walks (walk_id TEXT PRIMARY KEY,started_at INTEGER NOT NULL,sealed INTEGER NOT NULL DEFAULT 0,event_count INTEGER NOT NULL DEFAULT 0,batch_count INTEGER NOT NULL DEFAULT 0,capture_error INTEGER NOT NULL DEFAULT 0,metadata TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS gps_events (walk_id TEXT NOT NULL,sequence INTEGER NOT NULL,batch_number INTEGER NOT NULL,event_index INTEGER NOT NULL,received_at INTEGER NOT NULL,owner TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(walk_id,sequence));`;
async function lifecycle(tx: SqlConnection) {
  const row = await tx.getFirstAsync<{ body: string }>(
    'SELECT body FROM diagnostic_state WHERE id=1;',
  );
  if (!row) throw new Error('Tracking state unavailable');
  return decodeState(row.body);
}
const collecting = (phase: string) => phase === 'starting' || phase === 'tracking';
export class GpsStore {
  private database: SqlDatabase;
  constructor(database: SqlDatabase) {
    this.database = database;
  }
  async begin(
    walkId: string,
    enabled: boolean,
    metadata: {
      graphFingerprint: string;
      matcherProfile: string;
      policyFingerprint?: string;
      settingsFingerprint?: string;
      buildRevision: string;
      sampling: { profile: string; timeInterval: number; distanceInterval: number };
    },
  ): Promise<void> {
    await this.database.withExclusiveTransactionAsync(async (tx) => {
      await tx.execAsync('PRAGMA busy_timeout=5000;');
      await tx.runAsync('UPDATE diagnostic_state SET revision=revision WHERE id=1;');
      const state = await lifecycle(tx);
      if (state.sessionId !== walkId || state.phase !== 'starting')
        throw new Error('GPS recording walk changed');
      if (!enabled) return;
      if (
        !/^[a-f0-9]{64}$/.test(metadata.graphFingerprint) ||
        !/^(?:[a-f0-9]{7,40}(?:-dirty)?|unversioned-local)$/.test(metadata.buildRevision)
      )
        throw new Error('Invalid GPS metadata');
      await tx.runAsync(
        'INSERT INTO gps_walks(walk_id,started_at,metadata) VALUES(?,?,?);',
        walkId,
        state.startedAtMs,
        JSON.stringify({
          schemaVersion: 1,
          kind: 'consented-adult-phone-gps',
          walkId,
          startedAtMs: state.startedAtMs,
          graphFingerprint: metadata.graphFingerprint,
          matcherProfile: metadata.matcherProfile,
          coveragePolicyFingerprint: metadata.policyFingerprint ?? null,
          matcherSettingsFingerprint: metadata.settingsFingerprint ?? null,
          buildRevision: metadata.buildRevision,
          sampling: { ...metadata.sampling },
          privacy: 'private-raw-coordinates-no-automatic-upload',
          eventLimit: GPS_EVENT_LIMIT,
        }),
      );
    });
  }
  async append(
    expectedWalkId: string,
    events: readonly unknown[],
    receivedAtMs: number,
    owner: string,
  ): Promise<void> {
    try {
      // Most walks have no recording. They should not take a writer lock for this feature.
      if (
        !(await this.database.getFirstAsync(
          'SELECT 1 FROM gps_walks WHERE walk_id=? AND sealed=0 AND capture_error=0;',
          expectedWalkId,
        ))
      )
        return;
      if (
        !Number.isSafeInteger(receivedAtMs) ||
        receivedAtMs < 0 ||
        !/^[A-Za-z0-9_-]{1,80}$/.test(owner)
      )
        throw new Error('Invalid GPS callback metadata');
      await this.database.withExclusiveTransactionAsync(async (tx) => {
        await tx.execAsync('PRAGMA busy_timeout=5000;');
        await tx.runAsync('UPDATE diagnostic_state SET revision=revision WHERE id=1;');
        const state = await lifecycle(tx);
        if (state.sessionId !== expectedWalkId || !collecting(state.phase)) return;
        const recording = await tx.getFirstAsync<{
          event_count: number;
          batch_count: number;
          capture_error: number;
          sealed: number;
        }>(
          'SELECT event_count,batch_count,sealed,capture_error FROM gps_walks WHERE walk_id=?;',
          expectedWalkId,
        );
        if (!recording || recording.sealed || recording.capture_error) return;
        if (recording.event_count + events.length > GPS_EVENT_LIMIT) {
          await this.markIncomplete(tx, expectedWalkId);
          return;
        }
        await tx.execAsync('SAVEPOINT gps_batch;');
        try {
          for (let index = 0; index < events.length; index++)
            await tx.runAsync(
              'INSERT INTO gps_events(walk_id,sequence,batch_number,event_index,received_at,owner,body) VALUES(?,?,?,?,?,?,?);',
              expectedWalkId,
              recording.event_count + index + 1,
              recording.batch_count + 1,
              index,
              receivedAtMs,
              owner,
              JSON.stringify(gpsEvent(events[index])),
            );
          await tx.runAsync(
            'UPDATE gps_walks SET event_count=event_count+?,batch_count=batch_count+1 WHERE walk_id=?;',
            events.length,
            expectedWalkId,
          );
        } catch {
          // Roll back partial events and mark the failed recording before Stop can seal it.
          await tx.execAsync('ROLLBACK TO gps_batch;');
          await this.markIncomplete(tx, expectedWalkId);
        }
        await tx.execAsync('RELEASE gps_batch;');
      });
    } catch {
      // A recorder-only write failure must not prevent matching. Persist only a bounded flag.
      await this.markIncomplete(this.database, expectedWalkId).catch(() => undefined);
    }
  }
  private async markIncomplete(tx: SqlConnection, walkId: string) {
    await tx.runAsync('UPDATE gps_walks SET capture_error=1 WHERE walk_id=?;', walkId);
  }
  async list(limit = 20): Promise<GpsRecording[]> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000)
      throw new Error('Invalid recording list size');
    const row = await this.database.getFirstAsync<{ body: string }>(
      `SELECT json_group_array(json_object('walkId',walk_id,'startedAtMs',started_at,'sealed',json(CASE WHEN sealed=1 THEN 'true' ELSE 'false' END),'eventCount',event_count,'batchCount',batch_count,'captureError',json(CASE WHEN capture_error=1 THEN 'true' ELSE 'false' END))) AS body FROM (SELECT * FROM gps_walks ORDER BY started_at DESC LIMIT ?);`,
      limit,
    );
    return JSON.parse(row?.body ?? '[]') as GpsRecording[];
  }
  async exportLines(walkId: string, write: (line: string) => Promise<void>): Promise<void> {
    const row = await this.database.getFirstAsync<{
      metadata: string;
      sealed: number;
      event_count: number;
      batch_count: number;
      capture_error: number;
    }>(
      'SELECT metadata,sealed,event_count,batch_count,capture_error FROM gps_walks WHERE walk_id=?;',
      walkId,
    );
    if (!row || !row.sealed) throw new Error('Stop the GPS recording before exporting.');
    // A read transaction keeps paginated data stable against concurrent deletion.
    await this.database.withExclusiveTransactionAsync(async (tx) => {
      const current = await tx.getFirstAsync<{
        metadata: string;
        sealed: number;
        event_count: number;
        batch_count: number;
        capture_error: number;
      }>(
        'SELECT metadata,sealed,event_count,batch_count,capture_error FROM gps_walks WHERE walk_id=?;',
        walkId,
      );
      if (!current || !current.sealed) throw new Error('Recording changed');
      await write(
        JSON.stringify({
          type: 'header',
          ...JSON.parse(current.metadata),
          sealed: true,
          eventCount: current.event_count,
          batchCount: current.batch_count,
          captureComplete: current.capture_error === 0,
        }) + '\n',
      );
      let last = 0,
        written = 0;
      while (true) {
        const page = await tx.getFirstAsync<{ body: string }>(
          `SELECT json_group_array(json_object('type','event','sequence',sequence,'batchNumber',batch_number,'eventIndex',event_index,'receivedAtMs',received_at,'owner',owner,'event',json(body))) AS body FROM (SELECT * FROM gps_events WHERE walk_id=? AND sequence>? ORDER BY sequence LIMIT 256);`,
          walkId,
          last,
        );
        const events = JSON.parse(page?.body ?? '[]') as { sequence: number }[];
        if (!events.length) break;
        await write(events.map((event) => JSON.stringify(event)).join('\n') + '\n');
        last = events[events.length - 1].sequence;
        written += events.length;
      }
      if (written !== current.event_count) throw new Error('Recording is incomplete');
      await write(JSON.stringify({ type: 'footer', eventCount: written, complete: true }) + '\n');
    });
  }
  async delete(walkId: string): Promise<void> {
    await this.database.withExclusiveTransactionAsync(async (tx) => {
      await tx.execAsync('PRAGMA busy_timeout=5000;');
      await tx.runAsync('UPDATE diagnostic_state SET revision=revision WHERE id=1;');
      const state = await lifecycle(tx);
      if (state.sessionId === walkId && collecting(state.phase))
        throw new Error('Stop recording before deleting.');
      // secure_delete reduces residual content in database pages, not external copies/backups.
      await tx.execAsync('PRAGMA secure_delete=ON;');
      await tx.runAsync('DELETE FROM gps_events WHERE walk_id=?;', walkId);
      await tx.runAsync('DELETE FROM gps_walks WHERE walk_id=?;', walkId);
    });
    await this.database.execAsync('PRAGMA wal_checkpoint(TRUNCATE);');
  }
}
