import { spawnSync } from 'node:child_process';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { givingMemoryBack } from '../src/bundler-memory.ts';

// Built before the unit tests, as `project-config-package.test.ts` says.
const PUBLISHED = new URL('../dist/index.js', import.meta.url);
const IMMEDIATE_SIZE = 'MIMALLOC_ARENA_PURGE_IMMEDIATE_SIZE';

/** What the published adapter's allocators say they were told, and what is set once it is loaded. */
function loaded(env: Readonly<Record<string, string>>) {
  const code = `await import(${JSON.stringify(PUBLISHED)}); console.log(process.env.${IMMEDIATE_SIZE})`;
  const { stderr, stdout } = spawnSync(process.execPath, ['--input-type=module', '--eval', code], {
    encoding: 'utf8',
    env: { ...process.env, MIMALLOC_VERBOSE: '1', ...env },
  });
  const said = [...stderr.matchAll(/option 'arena_purge_immediate_size': (\d+ \w+)/gu)];
  return { sizes: said.map(([, size]) => size), after: stdout.trim() };
}

describe('the memory that a bundle was made in', () => {
  beforeEach(() => {
    vi.stubEnv(IMMEDIATE_SIZE, undefined);
  });

  it('is given back at once, by the bundler alone', () => {
    expect(loaded({})).toStrictEqual({ sizes: ['2048 KiB'], after: 'undefined' });
  });

  it('is given back as a project says, where it does', () => {
    const own = loaded({ [IMMEDIATE_SIZE]: '64MiB' });

    expect(own).toStrictEqual({ sizes: ['65536 KiB'], after: '64MiB' });
  });

  it('is no longer to be given back at once where the bundler could not be loaded', () => {
    const fails = (): never => {
      throw new Error(process.env[IMMEDIATE_SIZE]);
    };

    expect(() => givingMemoryBack(fails)).toThrow(/^2MiB$/u);
    expect(process.env).not.toHaveProperty(IMMEDIATE_SIZE);
  });
});
