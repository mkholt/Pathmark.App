import type { RollingCheckpoint } from '@pathmark/offline-matcher/rolling';
import type { HmmWalkStore } from '@/matching/live-hmm';
import { rollingCodec } from '@pathmark/offline-matcher/checkpoint-codec';
import { GpsStore } from '@/gps/store';
import * as SQLite from 'expo-sqlite';
import { SqlWalkStore } from '@/matching/sql-walk-store';
import { activeMapPacket } from '@/map-cache';
import { SqlLifecycleStore } from '@/matching/sql-lifecycle-store';
import { SharedCoverageWarningStore } from '@/shared-coverage-warning-store';
import type { StateStore } from '@/tracking-model';
let connection: Promise<SQLite.SQLiteDatabase> | undefined;
let store: Promise<SqlWalkStore<RollingCheckpoint>> | undefined;
let lifecycle: Promise<SqlLifecycleStore> | undefined;
async function getConnection() {
  connection ??= SQLite.openDatabaseAsync('pathmark-walks-v2.db').catch((error) => {
    connection = undefined;
    throw error;
  });
  return connection;
}
async function getLifecycleStore() {
  lifecycle ??= (async () => {
    const value = new SqlLifecycleStore(await getConnection());
    await value.initialize();
    return value;
  })().catch((error) => {
    lifecycle = undefined;
    throw error;
  });
  return lifecycle;
}
export const lifecycleStore: StateStore = {
  read: async () => (await getLifecycleStore()).read(),
  update: async (change) => (await getLifecycleStore()).update(change),
};
async function getStore(): Promise<SqlWalkStore<RollingCheckpoint>> {
  store ??= (async () => {
    const db = await getConnection(),
      packet = await activeMapPacket();
    if (!packet) throw new Error('The active walk map is missing.');
    const result = new SqlWalkStore<RollingCheckpoint>(
      db,
      packet.matcher,
      rollingCodec(packet.matcher.graph, packet.policy),
    );
    await result.initialize();
    return result;
  })().catch((error) => {
    store = undefined;
    throw error;
  });
  return store;
}
export async function resetTrackingMapStore() {
  store = undefined;
  await getStore();
}
export const trackingStore: HmmWalkStore = {
  read: async () => (await getStore()).read(),
  update: async (change) => (await getStore()).update(change),
  readWalk: async () => (await getStore()).readWalk(),
  commitTail: async (before, checkpoint) => (await getStore()).commitTail(before, checkpoint),
  commitBatch: async (before, state, checkpoint, diagnostics) =>
    (await getStore()).commitBatch(before, state, checkpoint, diagnostics),
};
export async function getGpsStore(): Promise<GpsStore> {
  await getLifecycleStore();
  return new GpsStore(await getConnection());
}

export async function getSharedCoverageWarningStore() {
  await getLifecycleStore();
  return new SharedCoverageWarningStore(await getConnection());
}
