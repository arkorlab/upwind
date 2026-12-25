import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { tracedFiles } from '../src/traced-files.ts';

/** How often the file system has been asked where a path leads. */
const asked = vi.hoisted(() => ({ count: 0 }));

vi.mock(import('node:fs'), async (importOriginal) => {
  const original = await importOriginal();
  const realpathSync = (...given: Parameters<typeof original.realpathSync>) => {
    asked.count += 1;
    return original.realpathSync(...given);
  };
  return { ...original, realpathSync: Object.assign(realpathSync, original.realpathSync) };
});

describe('the files traced by many outputs', () => {
  let root: string;

  beforeEach(async () => {
    const made = await mkdtemp(path.join(tmpdir(), 'upwind-traced-once-'));
    root = await realpath(made);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('are looked at once, however many outputs list them', async () => {
    // A package's declarations as pnpm keeps them, with the link that leads to them, and a file
    // of the application's own: what each route of a site that shows TypeScript lists.
    const stored = 'node_modules/.pnpm/@types+node@24.0.0/node_modules/@types/node';
    await mkdir(path.join(root, stored), { recursive: true });
    await writeFile(path.join(root, stored, 'package.json'), '{"name":"@types/node"}');
    await writeFile(path.join(root, stored, 'index.d.ts'), 'declare const node: 24;');
    await mkdir(path.join(root, 'node_modules/@types'), { recursive: true });
    await symlink(path.join(root, stored), path.join(root, 'node_modules/@types/node'), 'dir');
    await writeFile(path.join(root, 'data.json'), '{}');
    const names = [
      `${stored}/index.d.ts`,
      `${stored}/package.json`,
      'node_modules/@types/node',
      'data.json',
    ];
    const assets = Object.fromEntries(names.map((name) => [name, path.join(root, name)]));
    const read = (count: number) => {
      asked.count = 0;
      const outputs = Array.from({ length: count }, () => ({ assets }));
      const files = tracedFiles(outputs, root, path.join(root, '.next'));
      return { files, asked: asked.count };
    };

    const one = read(1);

    expect(one.files.map((file) => file.name)).toStrictEqual([
      'data.json',
      'node_modules/@types/node/index.d.ts',
      'node_modules/@types/node/package.json',
    ]);
    expect(read(300)).toStrictEqual(one);
  });
});
