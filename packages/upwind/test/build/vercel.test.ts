import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildsForVercel } from '../../src/build/vercel.ts';
import { ADAPTER_PATH_ENV } from '../../src/dev/adapter.ts';

/** Which builds are Vercel's own, which run on a Node.js older than upwind's (`cli.ts`). */

describe("a build of Vercel's own", () => {
  const projectDir = '/project';

  beforeEach(() => {
    vi.stubEnv('VERCEL', '1');
    vi.stubEnv(ADAPTER_PATH_ENV, undefined);
    vi.stubEnv('UPWIND_BUILD_TARGET', undefined);
  });

  afterEach(() => vi.unstubAllEnvs());

  it('is one that names no adapter where VERCEL is set', () => {
    expect(buildsForVercel({ projectDir })).toBe(true);
    expect(buildsForVercel({ projectDir, target: 'cloudflare' })).toBe(true);
  });

  it.each([
    ['VERCEL is not set', 'VERCEL', undefined],
    ['VERCEL is empty', 'VERCEL', ''],
    ['the environment names an adapter', ADAPTER_PATH_ENV, '/adapter.js'],
    ['the environment asks for the Node.js server', 'UPWIND_BUILD_TARGET', 'node'],
  ])('is not one where %s', (_, name, value) => {
    vi.stubEnv(name, value);

    expect(buildsForVercel({ projectDir })).toBe(false);
  });

  it('is not one asked for the Node.js server', () => {
    expect(buildsForVercel({ projectDir, target: 'node' })).toBe(false);
  });
});
