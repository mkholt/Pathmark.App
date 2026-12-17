import * as SQLite from 'expo-sqlite';
import type { MapPacket } from '@pathmark/maps';
import { PublicMapStore } from '@/public-map-store';
let store: Promise<PublicMapStore> | undefined;
const cache = new Map<string, MapPacket>();
async function db() {
  store ??= (async () => {
    const database = await SQLite.openDatabaseAsync('pathmark-public-maps-v1.db');
    await database.execAsync('PRAGMA journal_mode=WAL;');
    const result = new PublicMapStore(database);
    await result.initialize();
    return result;
  })().catch((error) => {
    store = undefined;
    throw error;
  });
  return store;
}
export async function cacheMapPacket(value: MapPacket) {
  const packet = await (await db()).put(value);
  cache.set(packet.descriptor.id, packet);
  return packet;
}
export async function cachedMapPacket(id: string): Promise<MapPacket | null> {
  if (cache.has(id)) return cache.get(id)!;
  const packet = await (await db()).get(id);
  if (packet) cache.set(id, packet);
  return packet;
}
export async function activeMapPacket(): Promise<MapPacket | null> {
  const id = await (await db()).selectedId();
  return id ? cachedMapPacket(id) : null;
}
// Only the serialized Start service calls this after Stop/final-save checks.
export async function selectMapPacket(packet: MapPacket) {
  await (await db()).select(packet);
  cache.set(packet.descriptor.id, packet);
}
