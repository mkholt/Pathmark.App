import {
  validateMapPacket,
  packetDigest,
  type MapPacket,
} from '../../../packages/maps/src/index.ts';
import type { MapRoutes } from './map-routes.ts';
import type { AreaDraft } from './areas.ts';
import { canonicalJson } from '../../../packages/graph-codec/src/index.ts';
import { coveredLength, type CoverageInput, type ManualCoverageInput } from './graphs.ts';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomUUID } from 'node:crypto';

export interface Account {
  id: string;
  name: string;
  isAdmin: boolean;
}
export interface VerifiedIdentity {
  nonce?: string;
  subject: string;
  name: string;
  email: string;
  emailIsAuthoritative: boolean;
}
interface AccountRow {
  id: string;
  name: string;
  is_admin: number;
}
interface MapRow {
  id: string;
  name: string;
  description: string;
}
interface AccessRow {
  is_creator: number;
  is_walker: number;
}
interface InviteRow {
  id: string;
  map_id: string;
  expires_at: number;
  redeemed_by: string | null;
}
interface SessionRow extends AccountRow {
  csrf: string;
}
interface WalkRow {
  id: string;
  map_id: string;
  account_id: string;
  name: string;
  created_at: string;
  map_name: string;
}
const normalizeEmail = (email: string) => email.trim().toLowerCase();
const hasBetaAccess = `is_admin=1 OR EXISTS (SELECT 1 FROM beta_access WHERE account_id=accounts.id)`;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const walkKey = (owner: string, id: string) => hash(JSON.stringify([owner, id]));

// Single-instance SQLite store.
export class Store {
  readonly db: DatabaseSync;
  private graphCache = new Map<string, MapPacket>();
  constructor(filename = ':memory:') {
    this.db = new DatabaseSync(filename);
    this.db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY, google_subject TEXT NOT NULL UNIQUE, name TEXT NOT NULL, email TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS beta_access(email TEXT NOT NULL PRIMARY KEY, account_id TEXT UNIQUE REFERENCES accounts(id));
      CREATE TABLE IF NOT EXISTS maps(id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS access(map_id TEXT NOT NULL REFERENCES maps(id), account_id TEXT NOT NULL REFERENCES accounts(id), is_creator INTEGER NOT NULL DEFAULT 0, is_walker INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(map_id,account_id));
      CREATE TABLE IF NOT EXISTS walks(id TEXT PRIMARY KEY, map_id TEXT NOT NULL REFERENCES maps(id), account_id TEXT NOT NULL REFERENCES accounts(id), name TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS invites(id TEXT PRIMARY KEY, map_id TEXT NOT NULL REFERENCES maps(id), token_hash TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL, redeemed_by TEXT REFERENCES accounts(id));
      CREATE TABLE IF NOT EXISTS login_challenges(token_hash TEXT PRIMARY KEY,expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), csrf TEXT NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1), allow_map_creation INTEGER NOT NULL);
      INSERT OR IGNORE INTO settings VALUES(1,1);
      CREATE TABLE IF NOT EXISTS graph_packages(id TEXT PRIMARY KEY,body TEXT NOT NULL,catalog INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS map_graph_versions(map_id TEXT NOT NULL REFERENCES maps(id),graph_id TEXT NOT NULL,PRIMARY KEY(map_id,graph_id));
      CREATE TABLE IF NOT EXISTS map_geometry_drafts(map_id TEXT PRIMARY KEY REFERENCES maps(id),body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS map_graphs(map_id TEXT PRIMARY KEY REFERENCES maps(id), graph_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS map_route_plans(map_id TEXT NOT NULL REFERENCES maps(id), graph_id TEXT NOT NULL REFERENCES graph_packages(id), revision TEXT NOT NULL, routes TEXT NOT NULL, PRIMARY KEY(map_id,graph_id));
      CREATE TABLE IF NOT EXISTS coverage_walks(id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), local_walk_id TEXT NOT NULL, map_id TEXT NOT NULL REFERENCES maps(id), graph_id TEXT NOT NULL, graph_fingerprint TEXT NOT NULL, payload_hash TEXT NOT NULL, confirmed_ids TEXT NOT NULL, started_at INTEGER NOT NULL, stopped_at INTEGER NOT NULL, received_at TEXT NOT NULL, UNIQUE(account_id,local_walk_id));
      CREATE TABLE IF NOT EXISTS coverage_walk_hides(walk_id TEXT NOT NULL REFERENCES coverage_walks(id) ON DELETE CASCADE, account_id TEXT NOT NULL REFERENCES accounts(id), PRIMARY KEY(walk_id,account_id));
      CREATE TABLE IF NOT EXISTS coverage_walk_undos(walk_id TEXT PRIMARY KEY REFERENCES coverage_walks(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS deleted_coverage_walks(submission_digest TEXT PRIMARY KEY, receipt_digest TEXT NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS manual_coverage(id TEXT PRIMARY KEY, map_id TEXT NOT NULL REFERENCES maps(id), graph_id TEXT NOT NULL REFERENCES graph_packages(id), account_id TEXT NOT NULL REFERENCES accounts(id), chunk_ids TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS manual_coverage_map ON manual_coverage(map_id,graph_id);
      CREATE TABLE IF NOT EXISTS deleted_maps(map_id TEXT PRIMARY KEY REFERENCES maps(id));`);
  }
  accountEmail(id: string): string | null {
    const row = this.db.prepare('SELECT email FROM accounts WHERE id=?').get(id);
    return row ? String(row.email) : null;
  }
  registerGraph(value: MapPacket, catalog = false) {
    const packet = validateMapPacket(value),
      id = packet.descriptor.id;
    const existing = this.graph(id);
    if (existing && packetDigest(existing) !== packetDigest(packet))
      throw new Error('Immutable graph ID already contains different geometry.');
    this.db
      .prepare(
        'INSERT INTO graph_packages VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET catalog=MAX(graph_packages.catalog,excluded.catalog)',
      )
      .run(id, canonicalJson(packet), Number(catalog));
    this.graphCache.set(id, packet);
    this.db
      .prepare(
        'INSERT OR IGNORE INTO map_graph_versions SELECT map_id,graph_id FROM map_graphs WHERE graph_id=?',
      )
      .run(id);
    return packet;
  }
  graph(id: string): MapPacket | null {
    const cached = this.graphCache.get(id);
    if (cached) return cached;
    const row = this.db.prepare('SELECT body FROM graph_packages WHERE id=?').get(id);
    if (!row) return null;
    const packet = validateMapPacket(JSON.parse(String(row.body)));
    this.graphCache.set(id, packet);
    return packet;
  }
  canUseGraph(user: Account, id: string) {
    if (!this.graph(id)) return false;
    if (
      user.isAdmin ||
      this.db.prepare('SELECT id FROM graph_packages WHERE id=? AND catalog=1').get(id)
    )
      return true;
    return Boolean(
      this.db
        .prepare(
          'SELECT v.graph_id FROM map_graph_versions v JOIN access a ON a.map_id=v.map_id WHERE v.graph_id=? AND a.account_id=? AND (a.is_creator=1 OR a.is_walker=1)',
        )
        .get(id, user.id),
    );
  }
  listGraphs(user: Account) {
    const rows = this.db.prepare('SELECT id FROM graph_packages ORDER BY id').all();
    return rows
      .filter((row) => this.canUseGraph(user, String(row.id)))
      .map((row) => this.graph(String(row.id))!.descriptor);
  }
  mapGraph(mapId: string): string | null {
    const row = this.db.prepare('SELECT graph_id FROM map_graphs WHERE map_id=?').get(mapId);
    return row ? String(row.graph_id) : null;
  }
  hasMapVersion(mapId: string, graphId: string) {
    return Boolean(
      this.db
        .prepare('SELECT graph_id FROM map_graph_versions WHERE map_id=? AND graph_id=?')
        .get(mapId, graphId),
    );
  }
  assignGraph(mapId: string, graphId: string) {
    if (!this.graph(graphId)) throw new Error('Graph package is unavailable.');
    this.db
      .prepare(
        'INSERT INTO map_graphs VALUES(?,?) ON CONFLICT(map_id) DO UPDATE SET graph_id=excluded.graph_id',
      )
      .run(mapId, graphId);
    this.db.prepare('INSERT OR IGNORE INTO map_graph_versions VALUES(?,?)').run(mapId, graphId);
  }
  routePlan(mapId: string, graphId: string) {
    const row = this.db
      .prepare('SELECT revision,routes FROM map_route_plans WHERE map_id=? AND graph_id=?')
      .get(mapId, graphId);
    return row
      ? { revision: String(row.revision), routes: JSON.parse(String(row.routes)) as MapRoutes }
      : null;
  }
  saveRoutePlan(
    mapId: string,
    graphId: string,
    expectedRevision: string | null,
    routes: MapRoutes,
  ) {
    return this.transaction(() => {
      if (this.mapGraph(mapId) !== graphId) return null;
      const current = this.routePlan(mapId, graphId);
      if ((current?.revision ?? null) !== expectedRevision) return null;
      const revision = randomUUID();
      this.db
        .prepare(
          `INSERT INTO map_route_plans VALUES(?,?,?,?)
        ON CONFLICT(map_id,graph_id) DO UPDATE SET revision=excluded.revision,routes=excluded.routes`,
        )
        .run(mapId, graphId, revision, JSON.stringify(routes));
      return { revision, routes };
    });
  }
  saveDraft(draft: AreaDraft) {
    this.db
      .prepare(
        'INSERT INTO map_geometry_drafts VALUES(?,?) ON CONFLICT(map_id) DO UPDATE SET body=excluded.body',
      )
      .run(draft.mapId, JSON.stringify(draft));
  }
  draft(mapId: string): AreaDraft | null {
    const row = this.db.prepare('SELECT body FROM map_geometry_drafts WHERE map_id=?').get(mapId);
    return row ? (JSON.parse(String(row.body)) as AreaDraft) : null;
  }
  publishDraft(mapId: string, draftId: string, packet: MapPacket): boolean {
    return this.transaction(() => {
      const draft = this.draft(mapId);
      if (!draft || draft.id !== draftId || draft.baseGraphId !== this.mapGraph(mapId))
        return false;
      this.registerGraph(packet);
      this.assignGraph(mapId, packet.descriptor.id);
      this.db.prepare('DELETE FROM map_geometry_drafts WHERE map_id=?').run(mapId);
      return true;
    });
  }
  coverage(mapId: string, graph: MapPacket['descriptor']) {
    const rows = this.db
      .prepare(
        `SELECT confirmed_ids AS ids FROM coverage_walks w WHERE map_id=? AND graph_fingerprint=?
          AND NOT EXISTS (SELECT 1 FROM coverage_walk_undos u WHERE u.walk_id=w.id)
        UNION ALL SELECT chunk_ids AS ids FROM manual_coverage WHERE map_id=? AND graph_id=?`,
      )
      .all(mapId, graph.graphFingerprint, mapId, graph.id);
    return [...new Set(rows.flatMap((row) => JSON.parse(String(row.ids)) as number[]))].sort(
      (a, b) => a - b,
    );
  }
  mapCoverageWalks(user: Account, mapId: string, packet: MapPacket) {
    // Match the fingerprint used by shared coverage, including equivalent graph versions.
    return this.db
      .prepare(
        `SELECT id,account_id,confirmed_ids,stopped_at FROM coverage_walks w
        WHERE map_id=? AND graph_fingerprint=? AND (?=1 OR account_id=?)
          AND NOT EXISTS (SELECT 1 FROM coverage_walk_undos u WHERE u.walk_id=w.id)
          AND NOT EXISTS (SELECT 1 FROM coverage_walk_hides h WHERE h.walk_id=w.id AND h.account_id=?)
        ORDER BY stopped_at DESC,id`,
      )
      .all(mapId, packet.descriptor.graphFingerprint, Number(user.isAdmin), user.id, user.id)
      .flatMap((row) => {
        const confirmedChunkIds = JSON.parse(String(row.confirmed_ids)) as number[];
        if (!confirmedChunkIds.length) return [];
        return [
          {
            id: String(row.id),
            isOwn: row.account_id === user.id,
            stoppedAtMs: Number(row.stopped_at),
            confirmedChunkIds,
            confirmedLengthM: coveredLength(confirmedChunkIds, packet),
          },
        ];
      });
  }
  exportCoverage(map: MapRow) {
    const currentGraphId = this.mapGraph(map.id);
    const versions = this.db
      .prepare('SELECT graph_id FROM map_graph_versions WHERE map_id=? ORDER BY graph_id')
      .all(map.id)
      .flatMap(({ graph_id }) => {
        const packet = this.graph(String(graph_id));
        if (!packet) return [];
        const graph = packet.descriptor;
        const coveredChunkIds = this.coverage(map.id, graph);
        const covered = new Set(coveredChunkIds);
        return [
          {
            graph,
            coveredChunkIds,
            coveredLengthM: coveredLength(coveredChunkIds, packet),
            source: packet.overlay.source,
            coveredRoadways: {
              type: 'FeatureCollection' as const,
              features: packet.overlay.pieces.features.filter(({ properties }) =>
                covered.has(properties.chunkId),
              ),
            },
          },
        ];
      });
    return {
      schemaVersion: 1 as const,
      map: { id: map.id, name: map.name },
      exportedAt: new Date().toISOString(),
      currentGraphId,
      versions,
    };
  }
  manualCoverageEntries(user: Account, mapId: string) {
    return this.db
      .prepare(
        `SELECT id,graph_id,chunk_ids,created_at FROM manual_coverage
        WHERE map_id=? AND (?=1 OR account_id=?) ORDER BY created_at DESC,id`,
      )
      .all(mapId, Number(user.isAdmin), user.id)
      .map((row) => ({
        id: String(row.id),
        graphId: String(row.graph_id),
        chunkIds: JSON.parse(String(row.chunk_ids)) as number[],
        createdAt: String(row.created_at),
      }));
  }
  addManualCoverage(user: Account, input: ManualCoverageInput) {
    const chunks = JSON.stringify([...input.chunkIds].sort((a, b) => a - b));
    return this.transaction(() => {
      const previous = this.db
        .prepare('SELECT map_id,graph_id,account_id,chunk_ids FROM manual_coverage WHERE id=?')
        .get(input.entryId);
      if (previous)
        return (
          previous.map_id === input.mapId &&
          previous.graph_id === input.graphId &&
          previous.account_id === user.id &&
          previous.chunk_ids === chunks
        );
      this.db
        .prepare('INSERT INTO manual_coverage VALUES(?,?,?,?,?,?)')
        .run(input.entryId, input.mapId, input.graphId, user.id, chunks, new Date().toISOString());
      return true;
    });
  }
  removeManualCoverage(user: Account, mapId: string, entryId: string) {
    this.db
      .prepare('DELETE FROM manual_coverage WHERE id=? AND map_id=? AND (?=1 OR account_id=?)')
      .run(entryId, mapId, Number(user.isAdmin), user.id);
  }
  submitCoverage(user: Account, input: CoverageInput) {
    const normalized = {
      ...input,
      confirmedChunkIds: [...input.confirmedChunkIds].sort((a, b) => a - b),
    };
    const digest = hash(canonicalJson(normalized));
    return this.transaction(() => {
      if (
        this.db
          .prepare('SELECT 1 FROM deleted_coverage_walks WHERE submission_digest=?')
          .get(walkKey(user.id, input.localWalkId))
      )
        return 'deleted' as const;
      const existing = this.db
        .prepare(
          'SELECT id,payload_hash,received_at FROM coverage_walks WHERE account_id=? AND local_walk_id=?',
        )
        .get(user.id, input.localWalkId);
      if (existing) {
        if (existing.payload_hash !== digest) return null;
        return { id: String(existing.id), receivedAt: String(existing.received_at) };
      }
      const id = randomUUID(),
        receivedAt = new Date().toISOString();
      this.db
        .prepare('INSERT INTO coverage_walks VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        .run(
          id,
          user.id,
          input.localWalkId,
          input.mapId,
          input.graphId,
          input.graphFingerprint,
          digest,
          JSON.stringify(normalized.confirmedChunkIds),
          input.startedAtMs,
          input.stoppedAtMs,
          receivedAt,
        );
      return { id, receivedAt };
    });
  }
  listCoverageWalks(user: Account, id?: string) {
    const rows = this.db
      .prepare(
        `SELECT w.*,m.name AS map_name,h.walk_id AS hidden,u.walk_id AS undone,active.graph_id AS current_graph_id
         FROM coverage_walks w JOIN maps m ON m.id=w.map_id
         LEFT JOIN map_graphs active ON active.map_id=w.map_id
         LEFT JOIN coverage_walk_hides h ON h.walk_id=w.id AND h.account_id=?
         LEFT JOIN coverage_walk_undos u ON u.walk_id=w.id
         WHERE (?=1 OR w.account_id=?) AND (? IS NULL OR w.id=?) ORDER BY w.stopped_at DESC`,
      )
      .all(user.id, Number(user.isAdmin), user.id, id ?? null, id ?? null);
    return rows.map((row) => ({
      id: String(row.id),
      mapId: String(row.map_id),
      mapName: String(row.map_name),
      mapVersionId: String(row.graph_id),
      // Use the same identity as coverage(), not the version ID: unchanged roadways can be republished.
      appliesToCurrentMap:
        typeof row.current_graph_id === 'string' &&
        this.graph(row.current_graph_id)?.descriptor.graphFingerprint === row.graph_fingerprint,
      isOwn: row.account_id === user.id,
      hidden: row.hidden !== null,
      undone: row.undone !== null,
      canUndo: row.undone === null && this.canWalk(user, String(row.map_id)),
      canRestore:
        row.undone !== null &&
        this.canRestoreCoverageWalk(user, String(row.map_id), String(row.graph_id)),
      startedAtMs: Number(row.started_at),
      stoppedAtMs: Number(row.stopped_at),
      receivedAt: String(row.received_at),
      confirmedLengthM: this.graph(String(row.graph_id))
        ? coveredLength(
            JSON.parse(String(row.confirmed_ids)) as number[],
            this.graph(String(row.graph_id))!,
          )
        : 0,
    }));
  }
  private readableCoverageWalk(user: Account, id: string) {
    return this.db
      .prepare(
        'SELECT map_id, graph_id, account_id, local_walk_id FROM coverage_walks WHERE id=? AND (?=1 OR account_id=?)',
      )
      .get(id, Number(user.isAdmin), user.id);
  }
  setCoverageWalkHidden(user: Account, id: string, hidden: boolean) {
    if (!this.readableCoverageWalk(user, id)) return false;
    this.db
      .prepare(
        hidden
          ? 'INSERT OR IGNORE INTO coverage_walk_hides VALUES(?,?)'
          : 'DELETE FROM coverage_walk_hides WHERE walk_id=? AND account_id=?',
      )
      .run(id, user.id);
    return true;
  }
  undoCoverageWalk(user: Account, id: string) {
    const walk = this.readableCoverageWalk(user, id);
    if (!walk || !this.canWalk(user, String(walk.map_id))) return false;
    // Keep the accepted receipt and idempotency key. A retried upload must not restore coverage.
    this.db.prepare('INSERT OR IGNORE INTO coverage_walk_undos VALUES(?)').run(id);
    return true;
  }
  private canRestoreCoverageWalk(user: Account, mapId: string, graphId: string) {
    return this.canWalk(user, mapId) && this.hasMapVersion(mapId, graphId) && !!this.graph(graphId);
  }
  restoreCoverageWalk(user: Account, id: string) {
    return this.transaction(() => {
      const walk = this.readableCoverageWalk(user, id);
      if (!walk || !this.canRestoreCoverageWalk(user, String(walk.map_id), String(walk.graph_id)))
        return false;
      this.db.prepare('DELETE FROM coverage_walk_undos WHERE walk_id=?').run(id);
      return true;
    });
  }
  wasCoverageWalkDeleted(user: Account, id: string) {
    return !!this.db
      .prepare('SELECT 1 FROM deleted_coverage_walks WHERE receipt_digest=?')
      .get(walkKey(user.id, id));
  }
  deleteUndoneCoverageWalk(user: Account, id: string) {
    return this.transaction(() => {
      const walk = this.readableCoverageWalk(user, id);
      if (!walk) return this.wasCoverageWalkDeleted(user, id) ? 'deleted' : 'missing';
      // Delete only an undone receipt; stale screens must not remove active coverage.
      const result = this.db
        .prepare(
          'DELETE FROM coverage_walks WHERE id=? AND EXISTS (SELECT 1 FROM coverage_walk_undos WHERE walk_id=?)',
        )
        .run(id, id);
      if (!result.changes) return 'active';
      // The walk, coverage IDs and visibility are gone. Keep only scoped hashes for retry/copy cleanup.
      const owner = String(walk.account_id);
      this.db
        .prepare('INSERT INTO deleted_coverage_walks VALUES(?,?)')
        .run(walkKey(owner, String(walk.local_walk_id)), walkKey(owner, id));
      return 'deleted';
    });
  }
  close() {
    this.db.close();
  }
  transaction<T>(action: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  grantBetaAccess(email: string) {
    const result = this.db
      .prepare('INSERT INTO beta_access(email) VALUES(?) ON CONFLICT(email) DO NOTHING')
      .run(normalizeEmail(email));
    return { added: result.changes === 1 };
  }
  verifiedAccount(identity: VerifiedIdentity, bootstrapSubject?: string): Account | null {
    const bootstrap = Boolean(bootstrapSubject) && identity.subject === bootstrapSubject;
    const row = this.db
      .prepare(
        `SELECT id,name,is_admin FROM accounts WHERE google_subject=? AND (${hasBetaAccess})`,
      )
      .get(identity.subject) as unknown as AccountRow | undefined;
    if (row && (!bootstrap || row.is_admin))
      return { id: row.id, name: row.name, isAdmin: Boolean(row.is_admin) };

    const email = normalizeEmail(identity.email);
    if (!bootstrap && !identity.emailIsAuthoritative) return null;
    return this.transaction(() => {
      // Claim the grant once. A later holder of the email cannot inherit the approved account.
      if (
        !bootstrap &&
        !this.db
          .prepare('SELECT 1 FROM beta_access WHERE email=? AND account_id IS NULL')
          .get(email)
      )
        return null;
      const account = this.db
        .prepare(
          `INSERT INTO accounts(id,google_subject,name,email,is_admin) VALUES(?,?,?,?,?)
           ON CONFLICT(google_subject) DO UPDATE SET email=excluded.email,
             is_admin=MAX(accounts.is_admin,excluded.is_admin)
           RETURNING id,name,is_admin`,
        )
        .get(
          randomUUID(),
          identity.subject,
          identity.name,
          email,
          Number(bootstrap),
        ) as unknown as AccountRow;
      if (!bootstrap)
        this.db.prepare('UPDATE beta_access SET account_id=? WHERE email=?').run(account.id, email);
      // Don't reactivate pre-beta cookies or carry older sessions across an admin promotion.
      this.db.prepare('DELETE FROM sessions WHERE account_id=?').run(account.id);
      return { id: account.id, name: account.name, isAdmin: Boolean(account.is_admin) };
    });
  }
  account(id: string): Account | null {
    const row = this.db
      .prepare('SELECT id,name,is_admin FROM accounts WHERE id=?')
      .get(id) as unknown as AccountRow | undefined;
    return row ? { id: row.id, name: row.name, isAdmin: Boolean(row.is_admin) } : null;
  }
  newLoginChallenge() {
    const nonce = randomBytes(32).toString('hex'),
      expiresAt = Date.now() + 5 * 60 * 1000;
    this.db.prepare('DELETE FROM login_challenges WHERE expires_at<=?').run(Date.now());
    this.db.prepare('INSERT INTO login_challenges VALUES(?,?)').run(hash(nonce), expiresAt);
    return { nonce, expiresAt };
  }
  loginChallenge(nonce: string | undefined) {
    if (!nonce || !/^[a-f0-9]{64}$/.test(nonce)) return null;
    const row = this.db
      .prepare('SELECT expires_at FROM login_challenges WHERE token_hash=? AND expires_at>?')
      .get(hash(nonce), Date.now());
    return row ? { nonce, expiresAt: Number(row.expires_at) } : null;
  }
  consumeLoginChallenge(nonce: string) {
    if (!/^[a-f0-9]{64}$/.test(nonce)) return false;
    return Boolean(
      this.db
        .prepare(
          'DELETE FROM login_challenges WHERE token_hash=? AND expires_at>? RETURNING token_hash',
        )
        .get(hash(nonce), Date.now()),
    );
  }
  newSession(accountId: string) {
    const token = randomBytes(32).toString('hex'),
      csrf = randomBytes(32).toString('hex');
    this.db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(Date.now());
    this.db
      .prepare('INSERT INTO sessions VALUES(?,?,?,?)')
      .run(hash(token), accountId, csrf, Date.now() + 8 * 60 * 60 * 1000);
    return { token, csrf };
  }
  session(token: string) {
    if (token.length !== 64) return null;
    const row = this.db
      .prepare(
        `SELECT accounts.id,name,is_admin,csrf FROM sessions
         JOIN accounts ON accounts.id=sessions.account_id
         WHERE token_hash=? AND expires_at>? AND (${hasBetaAccess})`,
      )
      .get(hash(token), Date.now()) as unknown as SessionRow | undefined;
    return row
      ? { account: { id: row.id, name: row.name, isAdmin: Boolean(row.is_admin) }, csrf: row.csrf }
      : null;
  }
  deleteSession(token: string) {
    this.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash(token));
  }
  settings() {
    const row = this.db.prepare('SELECT allow_map_creation FROM settings WHERE id=1').get()!;
    return { allowMapCreation: Boolean(row.allow_map_creation) };
  }
  setSettings(allow: boolean) {
    this.db.prepare('UPDATE settings SET allow_map_creation=? WHERE id=1').run(Number(allow));
  }
  map(id: string) {
    return this.db
      .prepare(
        'SELECT id,name,description FROM maps WHERE id=? AND id NOT IN (SELECT map_id FROM deleted_maps)',
      )
      .get(id) as unknown as MapRow | undefined;
  }
  access(mapId: string, accountId: string) {
    return this.db
      .prepare('SELECT is_creator,is_walker FROM access WHERE map_id=? AND account_id=?')
      .get(mapId, accountId) as unknown as AccessRow | undefined;
  }
  canEdit(user: Account, mapId: string) {
    return Boolean(this.map(mapId) && (user.isAdmin || this.access(mapId, user.id)?.is_creator));
  }
  canWalk(user: Account, mapId: string) {
    return Boolean(this.map(mapId) && (user.isAdmin || this.access(mapId, user.id)?.is_walker));
  }
  listMaps(user: Account) {
    const rows = this.db
      .prepare(
        `SELECT m.id,m.name,m.description,COALESCE(a.is_creator,0) AS is_creator,COALESCE(a.is_walker,0) AS is_walker
      FROM maps m LEFT JOIN access a ON a.map_id=m.id AND a.account_id=? WHERE m.id NOT IN (SELECT map_id FROM deleted_maps) AND (?=1 OR a.is_creator=1 OR a.is_walker=1) ORDER BY m.name`,
      )
      .all(user.id, Number(user.isAdmin));
    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      description: String(row.description),
      isCreator: Boolean(row.is_creator),
      isWalker: Boolean(row.is_walker),
      graphId: this.mapGraph(String(row.id)),
    }));
  }
  createMap(
    user: Account,
    input: { name: string; description?: string; graphId?: string; joinAsWalker?: boolean },
  ) {
    return this.transaction(() => {
      const id = randomUUID(),
        description = input.description ?? '';
      this.db.prepare('INSERT INTO maps VALUES(?,?,?)').run(id, input.name, description);
      this.db
        .prepare('INSERT INTO access VALUES(?,?,1,?)')
        .run(id, user.id, Number(input.joinAsWalker ?? false));
      if (input.graphId) this.assignGraph(id, input.graphId);
      return {
        id,
        name: input.name,
        description,
        isCreator: true,
        isWalker: Boolean(input.joinAsWalker),
        graphId: input.graphId ?? null,
      };
    });
  }
  updateMap(id: string, input: { name: string; description?: string }) {
    this.db
      .prepare('UPDATE maps SET name=?,description=? WHERE id=?')
      .run(input.name, input.description ?? '', id);
  }
  deleteMap(id: string) {
    this.transaction(() => {
      this.db.prepare('DELETE FROM coverage_walks WHERE map_id=?').run(id);
      this.db.prepare('DELETE FROM manual_coverage WHERE map_id=?').run(id);
      this.db.prepare('DELETE FROM map_geometry_drafts WHERE map_id=?').run(id);
      this.db.prepare('DELETE FROM map_route_plans WHERE map_id=?').run(id);
      this.db.prepare('DELETE FROM map_graph_versions WHERE map_id=?').run(id);
      this.db.prepare('DELETE FROM map_graphs WHERE map_id=?').run(id);
      this.db.prepare('DELETE FROM invites WHERE map_id=?').run(id);
      this.db.prepare('DELETE FROM access WHERE map_id=?').run(id);
      // Private walk records are not coverage. Keep the map label for those records only.
      if (this.db.prepare('SELECT 1 FROM walks WHERE map_id=? LIMIT 1').get(id)) {
        this.db.prepare("UPDATE maps SET description='' WHERE id=?").run(id);
        this.db.prepare('INSERT INTO deleted_maps VALUES(?)').run(id);
      } else this.db.prepare('DELETE FROM maps WHERE id=?').run(id);
    });
  }
  createInvite(mapId: string) {
    const token = randomBytes(32).toString('hex'),
      id = randomUUID(),
      expiry = Date.now() + 7 * 24 * 60 * 60 * 1000;
    this.db.prepare('INSERT INTO invites VALUES(?,?,?,?,NULL)').run(id, mapId, hash(token), expiry);
    return { id, token, expiresAt: new Date(expiry).toISOString() };
  }
  revokeInvite(mapId: string, id: string) {
    this.db.prepare('DELETE FROM invites WHERE map_id=? AND id=?').run(mapId, id);
  }
  invite(token: string) {
    return this.db
      .prepare('SELECT id,map_id,expires_at,redeemed_by FROM invites WHERE token_hash=?')
      .get(hash(token.toLowerCase())) as unknown as InviteRow | undefined;
  }
  preview(token: string, userId: string) {
    const invite = this.invite(token);
    if (
      !invite ||
      invite.expires_at <= Date.now() ||
      (invite.redeemed_by && invite.redeemed_by !== userId)
    )
      return null;
    const map = this.map(invite.map_id)!;
    return {
      name: map.name,
      description: map.description,
      expiresAt: new Date(invite.expires_at).toISOString(),
    };
  }
  join(token: string, userId: string) {
    return this.transaction(() => {
      const invite = this.invite(token);
      if (
        !invite ||
        (invite.redeemed_by && invite.redeemed_by !== userId) ||
        (!invite.redeemed_by && invite.expires_at <= Date.now())
      )
        return null;
      this.db
        .prepare('UPDATE invites SET redeemed_by=? WHERE id=? AND redeemed_by IS NULL')
        .run(userId, invite.id);
      this.db
        .prepare(
          `INSERT INTO access VALUES(?,?,0,1) ON CONFLICT(map_id,account_id) DO UPDATE SET is_walker=1`,
        )
        .run(invite.map_id, userId);
      return { mapId: invite.map_id };
    });
  }
  listWalks(user: Account) {
    const rows = this.db
      .prepare(
        `SELECT w.*,m.name AS map_name FROM walks w JOIN maps m ON m.id=w.map_id WHERE ?=1 OR w.account_id=? ORDER BY w.created_at DESC`,
      )
      .all(Number(user.isAdmin), user.id) as unknown as WalkRow[];
    return rows.map((row) => ({
      id: row.id,
      mapId: row.map_id,
      name: row.name,
      createdAt: row.created_at,
      isOwn: row.account_id === user.id,
      mapName: row.map_name,
    }));
  }
  createWalk(mapId: string, userId: string, name: string) {
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO walks VALUES(?,?,?,?,?)')
      .run(id, mapId, userId, name, new Date().toISOString());
    return { id };
  }
  ownWalk(user: Account, id: string) {
    return Boolean(
      this.db
        .prepare('SELECT id FROM walks WHERE id=? AND (?=1 OR account_id=?)')
        .get(id, Number(user.isAdmin), user.id),
    );
  }
  updateWalk(id: string, name: string) {
    this.db.prepare('UPDATE walks SET name=? WHERE id=?').run(name, id);
  }
  deleteWalk(id: string) {
    this.transaction(() => {
      const walk = this.db.prepare('DELETE FROM walks WHERE id=? RETURNING map_id').get(id);
      if (!walk) return;
      const mapId = String(walk.map_id);
      const removed = this.db
        .prepare(
          'DELETE FROM deleted_maps WHERE map_id=? AND NOT EXISTS (SELECT 1 FROM walks WHERE map_id=?)',
        )
        .run(mapId, mapId);
      if (removed.changes) this.db.prepare('DELETE FROM maps WHERE id=?').run(mapId);
    });
  }
}
