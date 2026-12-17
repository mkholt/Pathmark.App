import * as SQLite from 'expo-sqlite';
import { ParticipantStore } from '@/participant-store';
let database: Promise<SQLite.SQLiteDatabase> | undefined;
export async function participantStore(origin?: string) {
  database ??= (async () => {
    const db = await SQLite.openDatabaseAsync('pathmark-participant-v1.db');
    await new ParticipantStore(db).initialize();
    return db;
  })().catch((error) => {
    database = undefined;
    throw error;
  });
  return new ParticipantStore(await database, origin);
}
