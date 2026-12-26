import {
  validateMapPacket,
  packetDigest,
  type MapPacket,
} from '../../../packages/maps/src/index.ts';
import type { SqlConnection } from './matching/sql-walk-store.ts';
export class PublicMapStore {
  private db: SqlConnection;
  constructor(db: SqlConnection) {
    this.db = db;
  }
  async initialize() {
    await this.db.execAsync(
      'CREATE TABLE IF NOT EXISTS map_packets(id TEXT PRIMARY KEY,body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS map_selection(id INTEGER PRIMARY KEY CHECK(id=1),graph_id TEXT NOT NULL);',
    );
  }
  async put(value: MapPacket) {
    const packet = validateMapPacket(value),
      previous = await this.get(packet.descriptor.id);
    if (previous && packetDigest(previous) !== packetDigest(packet))
      throw new Error('Cached map ID has different geometry.');
    await this.db.runAsync(
      'INSERT OR IGNORE INTO map_packets VALUES(?,?)',
      packet.descriptor.id,
      JSON.stringify(packet),
    );
    return packet;
  }
  async get(id: string): Promise<MapPacket | null> {
    const row = await this.db.getFirstAsync<{ body: string }>(
      'SELECT body FROM map_packets WHERE id=?',
      id,
    );
    return row ? validateMapPacket(JSON.parse(row.body)) : null;
  }
  async select(packet: MapPacket) {
    await this.put(packet);
    await this.db.runAsync(
      'INSERT INTO map_selection VALUES(1,?) ON CONFLICT(id) DO UPDATE SET graph_id=excluded.graph_id',
      packet.descriptor.id,
    );
  }
  async selectedId(): Promise<string | null> {
    const row = await this.db.getFirstAsync<{ graph_id: string }>(
      'SELECT graph_id FROM map_selection WHERE id=1',
    );
    return row?.graph_id ?? null;
  }
  async selected(): Promise<MapPacket | null> {
    const row = await this.db.getFirstAsync<{ graph_id: string }>(
      'SELECT graph_id FROM map_selection WHERE id=1',
    );
    if (!row) return null;
    const packet = await this.get(row.graph_id);
    if (!packet) throw new Error('The selected map is missing.');
    return packet;
  }
}
export class ExplicitStartGate {
  private queue: Promise<unknown> = Promise.resolve();
  private epoch = 0;
  private blocked = false;
  cancelPending() {
    this.epoch++;
  }
  async whileBlocked<T>(action: () => Promise<T>): Promise<T> {
    if (this.blocked) throw new Error('Walk starts are already paused.');
    this.blocked = true;
    this.cancelPending();
    try {
      return await action();
    } finally {
      this.blocked = false;
    }
  }
  run<T>(action: (check: () => void) => Promise<T>): Promise<T> {
    if (this.blocked) return Promise.reject(new Error('Walk starts are paused.'));
    const epoch = this.epoch,
      check = () => {
        if (epoch !== this.epoch)
          throw new Error('Start cancelled by Stop. Press Start explicitly to try again.');
      };
    const result = this.queue.then(() => {
      check();
      return action(check);
    });
    this.queue = result.catch(() => undefined);
    return result;
  }
}
