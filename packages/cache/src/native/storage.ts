import type { DatabaseSync } from 'node:sqlite';

import { transaction } from './sql.ts';

/** The timer that rings an alarm in this process. */
interface AlarmTimer {
  readonly set: (at: number) => void;
  readonly clear: () => void;
}

/**
 * As much of a Durable Object's storage as the authority uses, over the server's database: its SQL,
 * its transactions, and an alarm whose moment outlives the process.
 */
export function nativeStorage(
  database: DatabaseSync,
  sql: SqlStorage,
  timer: AlarmTimer,
): DurableObjectStorage {
  database.exec(
    'CREATE TABLE IF NOT EXISTS native_alarm (id INTEGER PRIMARY KEY CHECK(id=1), at INTEGER NOT NULL)',
  );
  return {
    sql,
    transactionSync: <T>(body: () => T) => transaction(database, body),
    getAlarm: () => {
      const row = database.prepare('SELECT at FROM native_alarm WHERE id=1').get();
      return Promise.resolve(typeof row?.['at'] === 'number' ? row['at'] : null);
    },
    setAlarm: (at: number | Date) => {
      const moment = Number(at);
      database
        .prepare(
          'INSERT INTO native_alarm(id,at) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at',
        )
        .run(moment);
      timer.set(moment);
      return Promise.resolve();
    },
    deleteAlarm: () => {
      database.exec('DELETE FROM native_alarm');
      timer.clear();
      return Promise.resolve();
    },
  } as unknown as DurableObjectStorage;
}
