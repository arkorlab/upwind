import { worldError, type WorldRefusalError } from '../failures.ts';
import { MAX_RUN_BYTES } from '../limits.ts';
import type { Sql } from '../schema-on-demand.ts';

/** Whether the run's object holds what it may (`MAX_RUN_BYTES`), its free pages counted too. */
export function isFull(sql: Pick<Sql, 'bytes'>): boolean {
  return sql.bytes() >= MAX_RUN_BYTES;
}

/** The refusal of a write to a run whose object is full (`isFull`). */
export function storageFull(): WorldRefusalError {
  return worldError(
    `A run's object holds at most ${String(MAX_RUN_BYTES)} bytes, and this one is full`,
    { status: 409, code: 'RUN_STORAGE_FULL' },
  );
}

/** `sql`'s object with room for a write, refused (`storageFull`) where it is full. */
export function requireRoom(sql: Pick<Sql, 'bytes'>): void {
  if (isFull(sql)) {
    throw storageFull();
  }
}
