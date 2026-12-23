import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server';
import type { AppRouter } from '@pathmark/api/router';
import type { SqlDatabase } from './matching/sql-walk-store.ts';
import type { TrackingStatus } from './tracking-model.ts';
import type { LocalProgress } from './matching/local-progress.ts';

type Inputs = inferRouterInputs<AppRouter>;
type Outputs = inferRouterOutputs<AppRouter>;
type AreaCacheExtras = 'preview' | 'routePlan';
export type CachedArea = Omit<Outputs['getArea'], AreaCacheExtras> &
  Partial<Pick<Outputs['getArea'], AreaCacheExtras>>;
export type WalkRouteScope = NonNullable<CachedArea['routePlan']>['routes'][number];
export type Submission = Inputs['submitCoverage'];
export type LocalAreaWalk = {
  localId: string;
  mapId: string;
  name: string;
  route: WalkRouteScope | null;
  state: 'collecting' | 'pending' | 'shared';
  payload: Submission | null;
  receipt: Outputs['submitCoverage'] | null;
};
export class ParticipantStore {
  private db: SqlDatabase;
  private prefix: string;
  constructor(db: SqlDatabase, origin?: string) {
    this.db = db;
    // Legacy rows had no origin. Preserve them without assigning them to an unverified server.
    this.prefix = origin === undefined ? '' : `origin:${origin} `;
  }
  private owner(id: string) {
    return this.prefix + id;
  }
  async initialize() {
    await this.db.execAsync(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS area_cache(owner TEXT NOT NULL,map_id TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(owner,map_id));
      CREATE TABLE IF NOT EXISTS participant_walks(local_id TEXT PRIMARY KEY,owner TEXT NOT NULL,map_id TEXT NOT NULL,name TEXT NOT NULL,binding TEXT NOT NULL,started_at INTEGER NOT NULL,state TEXT NOT NULL,payload TEXT,receipt TEXT);
      CREATE TABLE IF NOT EXISTS offline_account(id INTEGER PRIMARY KEY CHECK(id=1),subject TEXT NOT NULL,body TEXT NOT NULL);`);
  }
  async cache(owner: string, area: CachedArea) {
    await this.db.runAsync(
      'INSERT INTO area_cache VALUES(?,?,?) ON CONFLICT(owner,map_id) DO UPDATE SET body=excluded.body',
      this.owner(owner),
      area.id,
      JSON.stringify(area),
    );
  }
  async area(owner: string, id: string): Promise<CachedArea | null> {
    const row = await this.db.getFirstAsync<{ body: string }>(
      'SELECT body FROM area_cache WHERE owner=? AND map_id=?',
      this.owner(owner),
      id,
    );
    return row ? (JSON.parse(row.body) as CachedArea) : null;
  }
  async areas(owner: string): Promise<CachedArea[]> {
    // getFirstAsync is intentionally the common tested SQL adapter boundary.
    const row = await this.db.getFirstAsync<{ body: string }>(
      'SELECT json_group_array(json(body)) AS body FROM area_cache WHERE owner=?',
      this.owner(owner),
    );
    return row ? (JSON.parse(row.body) as CachedArea[]) : [];
  }
  async cacheAccount(subject: string, session: Outputs['getSession']) {
    await this.db.runAsync(
      'INSERT INTO offline_account VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET subject=excluded.subject,body=excluded.body',
      this.owner(subject),
      JSON.stringify(session),
    );
  }
  async account(subject: string): Promise<Outputs['getSession'] | null> {
    const row = await this.db.getFirstAsync<{ body: string }>(
      'SELECT body FROM offline_account WHERE id=1 AND subject=?',
      this.owner(subject),
    );
    return row ? (JSON.parse(row.body) as Outputs['getSession']) : null;
  }
  async clearAccount() {
    await this.db.runAsync(
      'DELETE FROM offline_account WHERE substr(subject,1,?)=?',
      this.prefix.length,
      this.prefix,
    );
    await this.db.runAsync(
      'DELETE FROM area_cache WHERE substr(owner,1,?)=?',
      this.prefix.length,
      this.prefix,
    );
    // Unshared local contributions retain their original owner; never transfer them to the next login.
  }
  async begin(
    owner: string,
    area: CachedArea,
    localId: string,
    startedAt: number,
    route?: WalkRouteScope,
  ) {
    if (!area.graph) throw new Error('Area graph unavailable.');
    await this.db.runAsync(
      "INSERT INTO participant_walks VALUES(?,?,?,?,?,?,'collecting',NULL,NULL)",
      localId,
      this.owner(owner),
      area.id,
      area.name,
      JSON.stringify({ ...area.graph, route }),
      startedAt,
    );
  }
  async observe(status: TrackingStatus, progress: LocalProgress) {
    if (
      !status.sessionId ||
      progress.walkId !== status.sessionId ||
      status.providerActive ||
      !progress.sealed ||
      progress.tailState === 'pending'
    )
      return;
    if (
      !['stopped', 'interrupted'].includes(status.phase) ||
      !status.stoppedAtMs ||
      progress.previousGraph
    )
      return;
    const row = await this.db.getFirstAsync<{
      map_id: string;
      binding: string;
      started_at: number;
      state: string;
    }>(
      'SELECT map_id,binding,started_at,state FROM participant_walks WHERE local_id=?',
      status.sessionId,
    );
    if (!row || row.state !== 'collecting') return;
    const graph = JSON.parse(row.binding) as NonNullable<CachedArea['graph']> & {
      route?: WalkRouteScope;
    };
    if (
      progress.graphFingerprint !== graph.graphFingerprint ||
      progress.policyFingerprint !== graph.policyFingerprint ||
      progress.settingsFingerprint !== graph.settingsFingerprint
    )
      throw new Error('Local coverage identity mismatch.');
    const allowed = graph.route ? new Set(graph.route.chunkIds) : null;
    const payload: Submission = {
      mapId: row.map_id,
      graphId: graph.id,
      graphFingerprint: graph.graphFingerprint,
      policyFingerprint: graph.policyFingerprint,
      settingsFingerprint: graph.settingsFingerprint,
      localWalkId: status.sessionId,
      startedAtMs: row.started_at,
      stoppedAtMs: status.stoppedAtMs,
      confirmedChunkIds: progress.confirmedChunkIds
        .filter((id) => !allowed || allowed.has(id))
        .sort((a, b) => a - b),
    };
    await this.db.runAsync(
      "UPDATE participant_walks SET state='pending',payload=? WHERE local_id=? AND state='collecting'",
      JSON.stringify(payload),
      status.sessionId,
    );
  }
  async unfinished(localId: string) {
    return !!(await this.db.getFirstAsync(
      "SELECT local_id FROM participant_walks WHERE local_id=? AND state='collecting'",
      localId,
    ));
  }
  async walks(owner: string): Promise<LocalAreaWalk[]> {
    const row = await this.db.getFirstAsync<{ body: string }>(
      "SELECT json_group_array(json_object('localId',local_id,'mapId',map_id,'name',name,'route',json_extract(binding,'$.route'),'state',state,'payload',json(payload),'receipt',json(receipt))) AS body FROM (SELECT * FROM participant_walks WHERE owner=? ORDER BY started_at,local_id)",
      this.owner(owner),
    );
    return row ? (JSON.parse(row.body) as LocalAreaWalk[]) : [];
  }
  async discard(owner: string, localId: string) {
    const result = await this.db.runAsync(
      "DELETE FROM participant_walks WHERE owner=? AND local_id=? AND state='pending'",
      this.owner(owner),
      localId,
    );
    return result.changes === 1;
  }
  async removeUploadedCopy(owner: string, receiptId: string) {
    await this.db.runAsync(
      "DELETE FROM participant_walks WHERE owner=? AND state='shared' AND json_extract(receipt,'$.id')=?",
      this.owner(owner),
      receiptId,
    );
  }
  async acknowledge(owner: string, localId: string, receipt: Outputs['submitCoverage']) {
    await this.db.runAsync(
      "UPDATE participant_walks SET state='shared',receipt=? WHERE owner=? AND local_id=? AND state='pending'",
      JSON.stringify(receipt),
      this.owner(owner),
      localId,
    );
  }
}

export async function fetchAndCacheArea(
  store: Pick<ParticipantStore, 'area' | 'cache'>,
  owner: string,
  id: string,
  fetchArea: () => Promise<CachedArea>,
  allowFallback: (error: unknown) => boolean,
) {
  let fresh: CachedArea;
  try {
    fresh = await fetchArea();
  } catch (error) {
    if (!allowFallback(error)) throw error;
    const cached = await store.area(owner, id);
    if (!cached) throw error;
    return { area: cached, offline: true };
  }
  // A successful server response is authoritative. A local write error must not resurrect stale access.
  await store.cache(owner, fresh);
  return { area: fresh, offline: false };
}

export type WalkShareRejection = 'unavailable' | 'conflict' | 'invalid' | 'deleted';
export type WalkShareRejections = Partial<Record<string, WalkShareRejection>>;

export async function shareForOwner(
  store: Pick<ParticipantStore, 'walks' | 'acknowledge'>,
  owner: string,
  getSession: () => Promise<Pick<Outputs['getSession'], 'id'>>,
  submit: (payload: Submission) => Promise<Outputs['submitCoverage']>,
  localId?: string,
  classifyRejection: (error: unknown) => WalkShareRejection | undefined = () => undefined,
): Promise<WalkShareRejections> {
  if ((await getSession()).id !== owner)
    throw new Error('The account changed. Do not transfer the local walk.');
  const rejections: WalkShareRejections = {};
  for (const walk of await store.walks(owner)) {
    if (
      walk.state !== 'pending' ||
      !walk.payload ||
      (localId !== undefined && localId !== walk.localId)
    )
      continue;
    let receipt: Outputs['submitCoverage'];
    try {
      receipt = await submit(walk.payload);
    } catch (error) {
      const rejection = classifyRejection(error);
      if (!rejection) throw error;
      rejections[walk.localId] = rejection;
      continue;
    }
    await store.acknowledge(owner, walk.localId, receipt);
  }
  return rejections;
}
