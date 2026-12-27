import os from 'node:os';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type BuildConfig, renderInOneProcessForStorage } from '../src/build-config.ts';

/** What a version of Next.js is left to render with, where it handed a config with this count over. */
function processes(cpus: number | undefined, nextVersion = '16.5.3'): number | undefined {
  const config = { experimental: { cpus } } as BuildConfig;
  renderInOneProcessForStorage(config, nextVersion);
  return config.experimental.cpus;
}

describe('the processes a build with local storage renders in', () => {
  beforeEach(() => {
    vi.stubEnv('UPWIND_LOCAL_RESOURCES', '1');
    vi.stubEnv('UPWIND_LOCAL_RESOURCES_SAID', '1');
    vi.stubEnv('CIRCLE_NODE_TOTAL', undefined);
    // A container that may use 4 of its machine's 16.
    vi.spyOn(os, 'cpus').mockReturnValue(Array.from({ length: 16 }));
    vi.spyOn(os, 'availableParallelism').mockReturnValue(4);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([
    ['the CPUs it may use', '16.5.3', 3],
    ['the CPUs of the machine', '16.4.5', 15],
    ['the ones or the others', '16.5.0-canary.7', 3],
    ['the ones or the others', '16.5.0-canary.7', 15],
    ['nothing', '16.5.3', undefined],
  ])('is one, where Next.js counts %s (%s, %s)', (_counted, version, cpus) => {
    expect(processes(cpus, version)).toBe(1);
  });

  it('is one where one is what Next.js counted too, and would go by the free memory instead', () => {
    vi.spyOn(os, 'availableParallelism').mockReturnValue(2);
    const config = { experimental: { cpus: 1, memoryBasedWorkersCount: true } } as BuildConfig;
    renderInOneProcessForStorage(config, '16.5.3');

    expect(config.experimental).toStrictEqual({ cpus: 1, memoryBasedWorkersCount: false });
  });

  it('is as many as the project chose, be it what another version would have counted', () => {
    expect(processes(2)).toBe(2);
    expect(processes(15)).toBe(15);
    expect(processes(3, '16.4.5')).toBe(3);
  });

  it('is judged by the count CircleCI declares, as Next.js takes it', () => {
    vi.stubEnv('CIRCLE_NODE_TOTAL', '8');

    expect(processes(7)).toBe(1);
    expect(processes(3)).toBe(3);
  });

  it('is left alone where the build has no local storage', () => {
    vi.stubEnv('UPWIND_LOCAL_RESOURCES', undefined);

    expect(processes(3)).toBe(3);
  });
});
