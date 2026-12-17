import { DatabaseSync } from 'node:sqlite';
import type { SqlConnection, SqlDatabase } from '../../apps/mobile/src/matching/sql-walk-store.ts';
export class SqliteTestDriver implements SqlDatabase {
  readonly connection: DatabaseSync;
  readonly filename: string;
  failPattern: string | null = null;
  constructor(filename: string) {
    this.filename = filename;
    this.connection = new DatabaseSync(filename);
  }
  private adapt(c: DatabaseSync): SqlConnection {
    return {
      execAsync: async (sql) => {
        c.exec(sql);
      },
      getFirstAsync: async <T>(sql: string, ...params: (string | number)[]) =>
        (c.prepare(sql).get(...params) as T) ?? null,
      runAsync: async (sql, ...params) => {
        if (this.failPattern && sql.startsWith(this.failPattern))
          throw new Error('Injected SQL failure');
        return { changes: Number(c.prepare(sql).run(...params).changes) };
      },
    };
  }
  execAsync(sql: string) {
    return this.adapt(this.connection).execAsync(sql);
  }
  getFirstAsync<T>(sql: string, ...params: (string | number)[]) {
    return this.adapt(this.connection).getFirstAsync<T>(sql, ...params);
  }
  runAsync(sql: string, ...params: (string | number)[]) {
    return this.adapt(this.connection).runAsync(sql, ...params);
  }
  async withExclusiveTransactionAsync(action: (c: SqlConnection) => Promise<void>): Promise<void> {
    const c = new DatabaseSync(this.filename);
    c.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; BEGIN;');
    try {
      await action(this.adapt(c));
      c.exec('COMMIT');
    } catch (e) {
      c.exec('ROLLBACK');
      throw e;
    } finally {
      c.close();
    }
  }
}
