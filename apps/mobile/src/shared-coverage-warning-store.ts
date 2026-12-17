import type { SqlConnection } from './matching/sql-walk-store.ts';

export type SharedCoverageWarning = 'area' | 'roadway';

// One snapshot for the current walk. It contains only graph-bound required section IDs,
// not fixes or private information about who previously marked those sections.
export const SHARED_COVERAGE_WARNING_SCHEMA = `
  CREATE TABLE IF NOT EXISTS shared_coverage_warning (
    id INTEGER PRIMARY KEY CHECK(id=1), walk_id TEXT NOT NULL, graph_fingerprint TEXT NOT NULL,
    shared_ids TEXT NOT NULL, all_covered INTEGER NOT NULL, phone INTEGER NOT NULL,
    detected INTEGER NOT NULL DEFAULT 0, dismissed INTEGER NOT NULL DEFAULT 0,
    phone_claimed INTEGER NOT NULL DEFAULT 0
  );`;

const trackingThisWalk = `EXISTS(SELECT 1 FROM diagnostic_state d WHERE d.id=1
  AND json_extract(d.body,'$.sessionId')=shared_coverage_warning.walk_id
  AND json_extract(d.body,'$.phase')='tracking')`;

export class SharedCoverageWarningStore {
  private readonly db: SqlConnection;
  constructor(db: SqlConnection) {
    this.db = db;
  }

  async begin(
    walkId: string,
    graphFingerprint: string,
    requiredIds: readonly number[],
    sharedIds: readonly number[],
    phone: boolean,
  ) {
    const shared = new Set(sharedIds);
    const marked = requiredIds.filter((id) => shared.has(id));
    await this.db.runAsync(
      `INSERT OR REPLACE INTO shared_coverage_warning
       (id,walk_id,graph_fingerprint,shared_ids,all_covered,phone) VALUES(1,?,?,?,?,?);`,
      walkId,
      graphFingerprint,
      JSON.stringify(marked),
      Number(marked.length > 0 && marked.length === requiredIds.length),
      Number(phone),
    );
  }

  async detectAndShouldAlert(walkId: string): Promise<boolean> {
    const match = await this.db.getFirstAsync<{ detected: number; phone: number }>(
      `SELECT detected,phone FROM shared_coverage_warning
       WHERE id=1 AND walk_id=? AND dismissed=0 AND ${trackingThisWalk}
         AND (detected=1 AND phone=1 AND phone_claimed=0 OR detected=0 AND (
           all_covered=1 OR (shared_ids<>'[]' AND EXISTS(
             SELECT c.value FROM matcher_walks w, json_each(w.body,'$.confirmedChunkIds') c
             WHERE w.walk_id=shared_coverage_warning.walk_id
               AND w.graph_fingerprint=shared_coverage_warning.graph_fingerprint
               AND json_extract(w.body,'$.sealed')=0
             INTERSECT
             SELECT value FROM json_each(shared_coverage_warning.shared_ids)
           ))
         ));`,
      walkId,
    );
    if (!match) return false;
    if (!match.detected) {
      // Stop or a newer walk may have won between the read and this write.
      await this.db.runAsync(
        `UPDATE shared_coverage_warning SET detected=1,shared_ids='[]'
         WHERE id=1 AND walk_id=? AND detected=0 AND ${trackingThisWalk};`,
        walkId,
      );
    }
    return !!match.phone;
  }

  async visible(walkId: string): Promise<SharedCoverageWarning | null> {
    const row = await this.db.getFirstAsync<{ all_covered: number }>(
      `SELECT all_covered FROM shared_coverage_warning
       WHERE id=1 AND walk_id=? AND detected=1 AND dismissed=0 AND ${trackingThisWalk};`,
      walkId,
    );
    return row ? (row.all_covered ? 'area' : 'roadway') : null;
  }

  async dismiss(walkId: string) {
    await this.db.runAsync(
      'UPDATE shared_coverage_warning SET dismissed=1 WHERE id=1 AND walk_id=? AND detected=1;',
      walkId,
    );
  }

  async claimPhoneAlert(walkId: string): Promise<SharedCoverageWarning | null> {
    // Claim before dispatching: duplicate callbacks/runtimes must not post twice.
    const row = await this.db.getFirstAsync<{ all_covered: number }>(
      `UPDATE shared_coverage_warning SET phone_claimed=1
       WHERE id=1 AND walk_id=? AND detected=1 AND phone=1 AND phone_claimed=0
         AND dismissed=0 AND ${trackingThisWalk}
       RETURNING all_covered;`,
      walkId,
    );
    return row ? (row.all_covered ? 'area' : 'roadway') : null;
  }
}
