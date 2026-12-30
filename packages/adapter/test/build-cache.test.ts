import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  truncate,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildCache, COMPILED_FILES, NO_CACHE } from '../src/build-cache.ts';
import { manglePackagesPlugin, manglerGetsWrong } from '../src/mangle-packages.ts';

const DAY_MS = 86_400_000;
const MIB = 1024 ** 2;

/** Which of the compiled files called `names` a build that begins now finds. */
function filesFound(distDir: string, names: readonly string[]): string[] {
  const cache = buildCache(distDir, COMPILED_FILES);
  return names.filter((name) => cache.recall<string>('file', [name]).answer === name);
}

/** Has an entry be one that a build so many days ago was the last to ask for. */
async function usedDaysAgo(file: string, days: number): Promise<void> {
  const used = new Date(Date.now() - days * DAY_MS);
  await utimes(file, used, used);
}

/** What a write comes to on a disk that may only be read. */
function refuse(): never {
  throw Object.assign(new Error('EROFS: read-only file system'), { code: 'EROFS' });
}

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

  it.each([
    // As it runs from its sources, which keep the patches in a directory of their own.
    ['the code of the adapter', path.join('src', 'patches', 'index.ts')],
    ['the version of a package it depends on', 'package.json'],
  ])('answers afresh once %s changed', async (_what, file) => {
    buildCache(distDir).remember('question', ['input'], () => 'of the adapter before');
    const edited = path.join(import.meta.dirname, '..', file);
    vi.resetModules();
    vi.doMock(import('node:fs'), async (original) => {
      const actual = await original();
      return {
        ...actual,
        readFileSync: ((read: string) => {
          return read === edited
            ? `${actual.readFileSync(read, 'utf8')}// edited`
            : actual.readFileSync(read);
        }) as unknown as typeof actual.readFileSync,
      };
    });
    try {
      const { buildCache: changed } = await import('../src/build-cache.ts');

      expect(changed(distDir).remember('question', ['input'], () => 'fresh')).toBe('fresh');
    } finally {
      vi.doUnmock('node:fs');
      vi.resetModules();
    }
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

  it('answers all the same where it cannot write', async () => {
    const cache = buildCache(distDir);
    await rm(kept, { recursive: true });
    // A file where the directory was: nothing can be written beneath it.
    await writeFile(kept, '');

    expect(cache.remember('question', ['input'], () => 'fresh')).toBe('fresh');
    expect(NO_CACHE.remember('question', ['input'], () => 'fresh')).toBe('fresh');
  });

  it('hands over an answer that is worked out elsewhere, and keeps it when it is there', () => {
    const { answer, keep } = buildCache(distDir).recall<string>('question', ['input']);

    expect(answer).toBeUndefined();

    keep?.('kept');

    expect(buildCache(distDir).recall('question', ['input']).answer).toBe('kept');
    expect(buildCache(distDir).recall('question', ['other']).answer).toBeUndefined();
    expect(buildCache(distDir).recall('other', ['input']).answer).toBeUndefined();
    // Under the same key as an answer worked out on the spot.
    expect(buildCache(distDir).remember('question', ['input'], () => 'fresh')).toBe('kept');

    // Nowhere to keep one, and none to be found.
    expect(NO_CACHE.recall('question', ['input'])).toStrictEqual({ answer: undefined });
  });

  describe('of the files it compiled', () => {
    let files: string;

    beforeEach(() => {
      files = path.join(kept, 'files');
    });

    /** Keeps an answer for each name, as a build so many days ago did, and says which file has it. */
    async function builtDaysAgo(names: Readonly<Record<string, number>>) {
      const entries: Record<string, string> = {};
      for (const [name, days] of Object.entries(names)) {
        buildCache(distDir, COMPILED_FILES).recall<string>('file', [name]).keep?.(name);
        const known = new Set(Object.values(entries));
        const listed = await readdir(files);
        const entry = listed.find((each) => !known.has(each)) ?? '';
        await usedDaysAgo(path.join(files, entry), days);
        entries[name] = entry;
      }
      return entries;
    }

    it('drops what the builds of the three days before the last did not ask for', async () => {
      await builtDaysAgo({ last: 10, 'two days before it': 12, 'four days before it': 14 });

      // However long ago the last was: its files are what this build starts from.
      expect(
        filesFound(distDir, ['last', 'two days before it', 'four days before it']),
      ).toStrictEqual(['last', 'two days before it']);
    });

    it('has every file of the last build for each Function of this one', async () => {
      await builtDaysAgo({ 'in the first': 10, 'in the second': 10 });

      // Opened once for each, and by the second time the first has asked for its own.
      expect(filesFound(distDir, ['in the first'])).toStrictEqual(['in the first']);
      expect(filesFound(distDir, ['in the second'])).toStrictEqual(['in the second']);
    });

    it('drops the ones used longest ago past a gibibyte', async () => {
      const days = { older: 2, newer: 1 };
      const entries = await builtDaysAgo(days);
      for (const [name, ago] of Object.entries(days)) {
        const file = path.join(files, entries[name] ?? '');
        await truncate(file, 600 * MIB);
        await usedDaysAgo(file, ago);
      }
      buildCache(distDir, COMPILED_FILES);

      await expect(readdir(files)).resolves.toStrictEqual([entries['newer']]);
    });

    it('keeps them apart from the rest, which each has its own time to be dropped in', async () => {
      await builtDaysAgo({ last: 10, 'long before it': 20 });
      buildCache(distDir).remember('question', ['input'], () => 'kept');

      expect(filesFound(distDir, ['last', 'long before it'])).toStrictEqual(['last']);
      expect(buildCache(distDir).remember('question', ['input'], () => 'fresh')).toBe('kept');
      await expect(readdir(kept)).resolves.toHaveLength(2);
    });
  });

  it('answers from what is there where nothing there may be written or dropped', async () => {
    buildCache(distDir).remember('question', ['old'], () => 'old');
    const [old = ''] = await readdir(kept);
    await usedDaysAgo(path.join(kept, old), 45);
    vi.resetModules();
    vi.doMock(import('node:fs'), async (original) => {
      const actual = await original();
      return { ...actual, unlinkSync: refuse, utimesSync: refuse, writeFileSync: refuse };
    });
    try {
      const { buildCache: readOnly } = await import('../src/build-cache.ts');

      expect(readOnly(distDir).remember('question', ['old'], () => 'fresh')).toBe('old');
      expect(readOnly(distDir).remember('question', ['input'], () => 'fresh')).toBe('fresh');
    } finally {
      vi.doUnmock('node:fs');
      vi.resetModules();
    }
  });

  it('answers all the same where another build drops the same entries', async () => {
    buildCache(distDir).remember('question', ['input'], () => 'kept');
    buildCache(distDir).remember('question', ['old'], () => 'old');
    const entries = await readdir(kept);
    for (const file of entries) {
      const at = path.join(kept, file);
      const entry = await readFile(at, 'utf8');
      if (entry.includes('"old"')) await usedDaysAgo(at, 45);
    }
    vi.resetModules();
    vi.doMock(import('node:fs'), async (original) => {
      const actual = await original();
      const gone = { name: 'gone.json', isFile: () => true };
      return {
        ...actual,
        // One listed that is gone by the time it is looked at, and one by the time it is dropped.
        readdirSync: ((directory: string, options: { withFileTypes: true }) => {
          const listed = actual.readdirSync(directory, options);
          return directory === kept ? [gone, ...listed] : listed;
        }) as unknown as typeof actual.readdirSync,
        unlinkSync: () => {
          throw Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' });
        },
      };
    });
    try {
      const { buildCache: shared } = await import('../src/build-cache.ts');

      expect(shared(distDir).remember('question', ['input'], () => 'fresh')).toBe('kept');
    } finally {
      vi.doUnmock('node:fs');
      vi.resetModules();
    }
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
