import { spawnSync } from 'node:child_process';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { givingMemoryBack } from '../src/bundler-memory.ts';

// Built before the unit tests, as `project-config-package.test.ts` says.
const PUBLISHED = new URL('../dist/index.js', import.meta.url);
const PURGE_DELAY = 'MIMALLOC_PURGE_DELAY';

/** What the allocators that the published adapter brings say they wait, and what is set once it is loaded. */
function loaded(env: Readonly<Record<string, string>>) {
  const code = `await import(${JSON.stringify(PUBLISHED)}); console.log(process.env.${PURGE_DELAY})`;
  const { stderr, stdout } = spawnSync(process.execPath, ['--input-type=module', '--eval', code], {
    encoding: 'utf8',
    env: { ...process.env, MIMALLOC_VERBOSE: '1', ...env },
  });
  const said = [...stderr.matchAll(/option 'purge_delay': (\d+)/gu)].map(([, delay]) => delay);
  return { delays: new Set(said), after: stdout.trim() };
}

describe('the memory that a bundle was made in', () => {
  beforeEach(() => {
    vi.stubEnv(PURGE_DELAY, undefined);
  });

  it('is given back at once, by the bundler alone', () => {
    expect(loaded({})).toStrictEqual({ delays: new Set(['0']), after: 'undefined' });
  });

  it('is given back when a project says, where it does', () => {
    expect(loaded({ [PURGE_DELAY]: '7' })).toStrictEqual({ delays: new Set(['7']), after: '7' });
  });

  it('is no longer to be given back at once where the bundler could not be loaded', () => {
    expect(() =>
      givingMemoryBack(() => {
        throw new Error(process.env[PURGE_DELAY]);
      }),
    ).toThrow(/^0$/u);
    expect(process.env).not.toHaveProperty(PURGE_DELAY);
  });
});
