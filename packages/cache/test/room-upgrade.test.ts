import { afterEach, describe, expect, it, vi } from 'vitest';

import { applySchema } from '../src/scope/schema.ts';
import { fullScope } from './support/full-scope.ts';

const MINUTE_MS = 60_000;

/** The table and the rows as version 0.8.0 leaves them: without what a full scope chooses by. */
function asWrittenBefore(sql: SqlStorage): void {
  for (const index of ['entries_made_by_age', 'entries_made_by_expiry', 'entries_without_value']) {
    sql.exec(`DROP INDEX ${index}`);
  }
  sql.exec('ALTER TABLE entries DROP COLUMN expires_at');
  sql.exec('ALTER TABLE entries DROP COLUMN held_bytes');
  sql.exec('DROP TABLE regeneration_windows');
}

function columnsOf(sql: SqlStorage): string[] {
  return [...sql.exec<{ name: string }>('PRAGMA table_info(entries)')].map(({ name }) => name);
}

function entriesOf(sql: SqlStorage): Record<string, SqlStorageValue>[] {
  return sql.exec('SELECT * FROM entries ORDER BY entry_id').toArray();
}

/** What a page expires by and holds, as its row says it. */
function measuresOf(sql: SqlStorage): Record<string, SqlStorageValue>[] {
  return sql
    .exec(`SELECT expires_at IS NOT NULL AS expires, held_bytes FROM entries
      WHERE pathname = '/lasting'`)
    .toArray();
}

describe('a scope that an older version filled', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('gains in place what it makes room by, and knows its pages by their generations', async () => {
    const scope = await fullScope({ entriesPerScope: 3 });
    await scope.seedPage('/');
    await scope.render('/lasting', 'lasting');
    await scope.render('/expired', 'expired', { made: Date.now() - MINUTE_MS, expire: 1 });
    const before = await scope.sql((sql) => {
      asWrittenBefore(sql);
      const rows = entriesOf(sql);
      applySchema(sql, []);
      applySchema(sql, []);
      return rows;
    });

    await expect(scope.sql(columnsOf)).resolves.toStrictEqual(
      expect.arrayContaining(['expires_at', 'held_bytes']),
    );
    await expect(scope.sql(entriesOf)).resolves.toStrictEqual(
      before.map((row) => ({ ...row, expires_at: null, held_bytes: null })),
    );

    await expect(scope.render('/asked-for', 'asked for')).resolves.toBe('quota_exceeded');

    await scope.tick();

    await expect(scope.render('/asked-for', 'asked for')).resolves.toBe('published');
    await expect(scope.served('/')).resolves.toBe(`the build's /`);
    await expect(scope.served('/lasting')).resolves.toBe('lasting');
    await expect(scope.served('/expired')).resolves.toBeUndefined();
    await expect(scope.sql(measuresOf)).resolves.toStrictEqual([
      { expires: 1, held_bytes: 'lasting'.length },
    ]);
  });
});
