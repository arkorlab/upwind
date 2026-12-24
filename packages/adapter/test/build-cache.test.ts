import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildCache, NO_CACHE } from '../src/build-cache.ts';
import { manglePackagesPlugin, manglerGetsWrong } from '../src/mangle-packages.ts';

const DAY_MS = 86_400_000;

describe('what a build keeps for the next', () => {
  let distDir: string;
  let kept: string;

  beforeEach(async () => {
    distDir = await mkdtemp(path.join(tmpdir(), 'upwind-build-cache-'));
    kept = path.join(distDir, 'cache', 'upwind');
  });

  afterEach(async () => {
    await rm(distDir, { recursive: true, force: true });
  });

  it('answers a question asked again of the same input without working it out', () => {
    const answer = vi.fn(() => ({ code: 'a', map: { mappings: ';' } }));

    const first = buildCache(distDir).remember('question', ['one', 'two'], answer);
    // Another build: nothing is carried over but what was written.
    const second = buildCache(distDir).remember('question', ['one', 'two'], answer);

    expect(answer).toHaveBeenCalledTimes(1);
    expect(second).toStrictEqual(first);
  });

  it.each([
    ['another input', 'question', ['one', 'three']],
    ['another question', 'other', ['one', 'two']],
    ['the same text split elsewhere', 'question', ['onet', 'wo']],
    ['one part fewer', 'question', ['onetwo']],
    ['one part more', 'question', ['one', 'two', '']],
  ])('works out the answer for %s', (_name, question, input) => {
    const answer = vi.fn(() => 'fresh');
    buildCache(distDir).remember('question', ['one', 'two'], () => 'kept');

    expect(buildCache(distDir).remember(question, input, answer)).toBe('fresh');
    expect(answer).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['false', false],
    ['an empty string', ''],
  ])('keeps an answer of %s as it was given', (_name, value) => {
    const answer = vi.fn(() => value);

    buildCache(distDir).remember('question', ['input'], answer);

    expect(buildCache(distDir).remember('question', ['input'], answer)).toBe(value);
    expect(answer).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['cut short', (entry: string) => entry.slice(0, entry.length / 2)],
    ['not an entry', () => '[]'],
    ['an entry under another key', (entry: string) => entry.replace(/"key":"./u, '"key":"x')],
    ['empty', () => ''],
  ])('works the answer out where what was kept is %s', async (_name, damage) => {
    buildCache(distDir).remember('question', ['input'], () => 'kept');
    const [file = ''] = await readdir(kept);
    const at = path.join(kept, file);
    await writeFile(at, damage(await readFile(at, 'utf8')));

    expect(buildCache(distDir).remember('question', ['input'], () => 'fresh')).toBe('fresh');
    // And keeps the fresh answer in its place.
    expect(buildCache(distDir).remember('question', ['input'], () => 'again')).toBe('fresh');
  });

  it('drops what no build asked for in a long while, and what a stopped build left', async () => {
    buildCache(distDir).remember('question', ['old'], () => 'old');
    buildCache(distDir).remember('question', ['used'], () => 'used');
    const long = new Date(Date.now() - 45 * DAY_MS);
    const entries = await readdir(kept);
    for (const file of entries) await utimes(path.join(kept, file), long, long);
    const abandoned = path.join(kept, 'entry.json.stopped.tmp');
    await writeFile(abandoned, '{');
    await utimes(abandoned, long, long);

    // Too old to be kept, so worked out again, and kept from then on.
    expect(buildCache(distDir).remember('question', ['used'], () => 'fresh')).toBe('fresh');

    const after = vi.fn(() => 'fresh');

    expect(buildCache(distDir).remember('question', ['used'], after)).toBe('fresh');
    expect(after).not.toHaveBeenCalled();
    await expect(readdir(kept)).resolves.toHaveLength(1);
  });

  it('keeps an answer a later build still asks for', async () => {
    buildCache(distDir).remember('question', ['input'], () => 'kept');
    const [file = ''] = await readdir(kept);
    const recent = new Date(Date.now() - 20 * DAY_MS);
    await utimes(path.join(kept, file), recent, recent);

    // Read twenty days on, which is what keeps it for thirty more.
    expect(buildCache(distDir).remember('question', ['input'], () => 'fresh')).toBe('kept');

    const later = new Date(Date.now() + 25 * DAY_MS);
    vi.useFakeTimers({ now: later, toFake: ['Date'] });
    try {
      expect(buildCache(distDir).remember('question', ['input'], () => 'fresh')).toBe('kept');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps nothing where there is no build output to keep it under', async () => {
    const missing = path.join(distDir, 'absent');
    const answer = vi.fn(() => 'fresh');

    expect(buildCache(missing).remember('question', ['input'], answer)).toBe('fresh');
    expect(buildCache(missing).remember('question', ['input'], answer)).toBe('fresh');
    expect(answer).toHaveBeenCalledTimes(2);
    await expect(readdir(missing)).rejects.toThrow('ENOENT');
  });

  it('answers all the same where the code of the adapter cannot be read', async () => {
    // A file only another user reads, beside the adapter's own: the key says which adapter it is.
    vi.resetModules();
    vi.doMock(import('node:fs'), async (original) => {
      const actual = await original();
      return {
        ...actual,
        readFileSync: (() => {
          throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
        }) as unknown as typeof actual.readFileSync,
      };
    });
    try {
      const { buildCache: unreadable } = await import('../src/build-cache.ts');

      expect(unreadable(distDir).remember('question', ['input'], () => 'fresh')).toBe('fresh');
      await expect(readdir(distDir)).resolves.toStrictEqual([]);
    } finally {
      vi.doUnmock('node:fs');
      vi.resetModules();
    }
  });

  it('leaves nothing half written behind where an entry cannot be put in place', async () => {
    const cache = buildCache(distDir);
    cache.remember('question', ['input'], () => 'kept');
    const [entry = ''] = await readdir(kept);
    // A directory where the entry goes: it is written beside, and cannot be moved over it.
    await rm(path.join(kept, entry));
    await mkdir(path.join(kept, entry));

    expect(cache.remember('question', ['input'], () => 'fresh')).toBe('fresh');
    await expect(readdir(kept)).resolves.toStrictEqual([entry]);
  });

  it('answers all the same where it cannot write', async () => {
    const cache = buildCache(distDir);
    await rm(kept, { recursive: true });
    // A file where the directory was: nothing can be written beneath it.
    await writeFile(kept, '');

    expect(cache.remember('question', ['input'], () => 'fresh')).toBe('fresh');
    expect(NO_CACHE.remember('question', ['input'], () => 'fresh')).toBe('fresh');
  });
});

/** A CommonJS module of React's with locals worth renaming and nothing the mangler gets wrong. */
const MODULE = `'use strict';
function describeComponentFrame(componentName, ownerName, sourceLocation) {
  var formattedComponentName = componentName || 'Unknown';
  var formattedOwnerName = ownerName ? ' (created by ' + ownerName + ')' : '';
  return '\\n    in ' + formattedComponentName + formattedOwnerName + (sourceLocation || '');
}
exports.describeComponentFrame = describeComponentFrame;
`;

/** The code of a module that was renamed; one left as written has none, and fails the test. */
function codeOf(result: unknown): string {
  if (typeof result !== 'object' || result === null || !('code' in result)) {
    throw new TypeError('the module was not renamed');
  }
  return String(result.code);
}

describe('the answers kept for a package renamed', () => {
  let project: string;
  let distDir: string;
  let id: string;

  beforeEach(async () => {
    project = await mkdtemp(path.join(tmpdir(), 'upwind-renamed-'));
    distDir = path.join(project, '.next');
    const react = path.join(project, 'node_modules', 'react');
    id = path.join(react, 'cjs', 'react.production.js');
    await mkdir(path.dirname(id), { recursive: true });
    await mkdir(distDir);
    await writeFile(path.join(react, 'package.json'), JSON.stringify({ name: 'react' }));
    await writeFile(id, MODULE);
  });

  afterEach(async () => {
    await rm(project, { recursive: true, force: true });
  });

  function renamedBy(code: string): unknown {
    const { transform } = manglePackagesPlugin(distDir);
    if (transform === undefined || typeof transform === 'function') throw new Error('no handler');
    const handler = transform.handler as (code: string, id: string) => unknown;
    return handler(code, id);
  }

  it('renames a module the same from what it kept as from its text', async () => {
    const first = renamedBy(MODULE);
    const entries = await readdir(path.join(distDir, 'cache', 'upwind'));
    const second = renamedBy(MODULE);

    expect(codeOf(first)).not.toContain('formattedComponentName');
    expect(entries).toHaveLength(1);
    expect(second).toStrictEqual(first);
    await expect(readdir(path.join(distDir, 'cache', 'upwind'))).resolves.toStrictEqual(entries);
  });

  it('renames a module whose text changed from its text', () => {
    const first = renamedBy(MODULE);
    const changed = MODULE.replace("'Unknown'", "'Anonymous'");

    expect(codeOf(renamedBy(changed))).toContain('Anonymous');
    expect(renamedBy(MODULE)).toStrictEqual(first);
  });

  it('keeps that a module is left as it was written', async () => {
    // An ES module is never renamed here, which is an answer worth keeping too.
    const source = 'export const value = 1;\n';

    expect(renamedBy(source)).toBeNull();
    expect(renamedBy(source)).toBeNull();
    await expect(readdir(path.join(distDir, 'cache', 'upwind'))).resolves.toHaveLength(1);
  });

  it('judges the mangler by the code handed over, whatever was kept for other code', () => {
    const cache = buildCache(distDir);
    const safe = 'export function add(first, second) { return first + second; }\n';

    expect(manglerGetsWrong('/runtime.js', safe, cache)).toBe(
      manglerGetsWrong('/runtime.js', safe),
    );
    expect(manglerGetsWrong('/runtime.js', 'not (a program', cache)).toBe(true);
    expect(manglerGetsWrong('/runtime.js', safe, buildCache(distDir))).toBe(false);
  });
});
