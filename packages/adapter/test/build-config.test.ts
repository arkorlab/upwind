import os from 'node:os';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type BuildConfig, renderInOneProcessForStorage } from '../src/build-config.ts';

/** What Next.js is left to render with, where a config with this count was handed over. */
function processes(cpus: number | undefined): number | undefined {
  const config = { experimental: { cpus } } as BuildConfig;
  renderInOneProcessForStorage(config);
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
    ['from 16.5.0 on, the CPUs it may use', 3],
    ['before that, those of the machine', 15],
    ['nothing', undefined],
  ])('is one, where Next.js counted %s', (_counted, cpus) => {
    expect(processes(cpus)).toBe(1);
  });

  it('is one where one is what Next.js counted too, and would go by the free memory instead', () => {
    vi.spyOn(os, 'availableParallelism').mockReturnValue(2);
    const config = { experimental: { cpus: 1, memoryBasedWorkersCount: true } } as BuildConfig;
    renderInOneProcessForStorage(config);

    expect(config.experimental).toStrictEqual({ cpus: 1, memoryBasedWorkersCount: false });
  });

  it('is as many as the project chose', () => {
    expect(processes(2)).toBe(2);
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
