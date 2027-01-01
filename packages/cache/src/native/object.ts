/* eslint-disable security/detect-non-literal-fs-filename -- Paths use the configured private cache directory and hashed opaque keys only. */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export type ObjectKind = 'blob' | 'kv';

export function objectFile(directory: string, kind: ObjectKind, key: string): string {
  const name = createHash('sha256').update(`${kind}\0${key}`).digest('hex');
  return path.join(directory, 'objects', name);
}

/** The writer publishes complete files by rename. A reader never needs SQLite or a write lock. */
export async function readObject(
  directory: string,
  kind: ObjectKind,
  key: string,
  signal?: AbortSignal,
): Promise<Uint8Array | undefined> {
  try {
    return await readFile(objectFile(directory, kind, key), { signal });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT')
      return undefined;
    throw error;
  }
}
