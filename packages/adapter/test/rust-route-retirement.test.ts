import { mkdir, mkdtemp, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  openOwnedEntry,
  removeOrphan,
  replaceEntry,
  signedWrapper,
} from '../src/rust-routes/detach-entry.ts';

describe('retired Rust route wrappers', () => {
  let projectDir: string;
  let route: string;
  let cache: string;
  const original = signedWrapper('export function GET() {}\n');
  const replacement = signedWrapper('export function POST() {}\n');

  beforeEach(async () => {
    projectDir = await mkdtemp(path.join(tmpdir(), 'upwind-retired-'));
    const directory = path.join(projectDir, 'app', 'messages');
    await mkdir(directory, { recursive: true });
    route = path.join(directory, 'route.upwind-rust.js');
    cache = path.join(projectDir, '.upwind', 'rust-routes');
    await replaceEntry(route, undefined, original, { projectDir, cache });
  });

  afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true });
  });

  it.each(['replacement', 'removal'] as const)(
    'preserves a save through an old handle after %s',
    async (operation) => {
      const previous = await openOwnedEntry(route);
      const editor = await open(route, 'r+');
      try {
        const identity = await editor.stat({ bigint: true });
        const options = { projectDir, cache };
        if (operation === 'replacement') await replaceEntry(route, previous, replacement, options);
        else await removeOrphan(route, previous!, options);
        const saved = 'export function OPTIONS() {}';
        await editor.truncate(0);
        await editor.writeFile(saved);
        const directory = path.join(cache, 'retired', 'app', 'messages');
        const files = await readdir(directory);

        expect(files).toHaveLength(1);

        const retired = path.join(directory, files[0]!);
        const active = operation === 'replacement' ? [path.basename(route)] : [];

        await expect(readFile(retired, 'utf8')).resolves.toBe(saved);
        await expect(stat(retired, { bigint: true })).resolves.toMatchObject({
          dev: identity.dev,
          ino: identity.ino,
        });
        await expect(readdir(path.dirname(route))).resolves.toStrictEqual(active);
      } finally {
        await editor.close();
        await previous?.handle.close();
      }
    },
  );

  it('leaves the cache untouched on repeated unchanged publications', async () => {
    const previous = await openOwnedEntry(route);
    try {
      await replaceEntry(route, previous, original, { projectDir, cache });
      await replaceEntry(route, previous, original, { projectDir, cache });

      await expect(stat(cache)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(readdir(path.dirname(route))).resolves.toStrictEqual([path.basename(route)]);
    } finally {
      await previous?.handle.close();
    }
  });

  it('leaves the inode beside its former route when the cache is unavailable', async () => {
    await writeFile(path.dirname(cache), 'project file');
    const previous = await openOwnedEntry(route);
    try {
      await removeOrphan(route, previous!, { projectDir, cache });

      const directory = path.dirname(route);
      const [retired] = await readdir(directory);

      expect(retired).toMatch(/^_upwind-recovery-/u);
      await expect(readFile(path.join(directory, retired!), 'utf8')).resolves.toBe(original);
      await expect(readFile(path.dirname(cache), 'utf8')).resolves.toBe('project file');
    } finally {
      await previous?.handle.close();
    }
  });
});
