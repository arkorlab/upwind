import { DatabaseSync } from 'node:sqlite';

import { describe, expect, it } from 'vitest';

import { transaction } from '../../src/native/sql.ts';

/** More than the twenty pages the database below may have, of 4 KiB each. */
const TOO_MUCH = new Uint8Array(200_000);

describe('a transaction the disk has no room for', () => {
  it('fails with what SQLite said, and leaves none behind', () => {
    const database = new DatabaseSync(':memory:');
    database.exec('CREATE TABLE kept (bytes BLOB); PRAGMA max_page_count = 20');
    const insert = database.prepare('INSERT INTO kept (bytes) VALUES (?)');

    expect(() => transaction(database, () => insert.run(TOO_MUCH))).toThrow(
      'database or disk is full',
    );
    expect(transaction(database, () => insert.run(new Uint8Array(1)).changes)).toBe(1);

    database.close();
  });
});
