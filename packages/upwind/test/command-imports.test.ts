import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The packages with a runtime, a bundler or a whole HTTP client in them. */
const HEAVY = ['miniflare', 'rolldown', 'wrangler', 'ws'];

/** Those of them loaded since the test began. */
const loaded: string[] = [];

describe('what a command loads before it does anything', () => {
  beforeEach(() => {
    vi.resetModules();
    loaded.length = 0;
    // Again for each test: a mock is made once, and a second test would not see it asked for.
    for (const name of HEAVY) {
      vi.doMock(name, () => {
        loaded.push(name);
        return {};
      });
    }
  });

  // Loaded by `upwind build` for a function that resolves a path, Miniflare held `next build` back by
  // a third of a second on every build. A command that comes to need one of them says so with an
  // `import()` where it does.
  it.each([
    ['build', () => import('../src/build/run.ts')],
    ['deploy', () => import('../src/deploy/command.ts')],
    ['deployments', () => import('../src/deploy/deployments.ts')],
    ['rollback', () => import('../src/deploy/rollback.ts')],
    ['destroy', () => import('../src/deploy/destroy.ts')],
    ['try', () => import('../src/try/command.ts')],
  ])('leaves what runs or bundles Workers out of `upwind %s`', async (_, load) => {
    await load();

    expect(loaded).toStrictEqual([]);
  });

  it('has Miniflare in `upwind dev`, which serves WebSockets through it', async () => {
    await import('../src/dev/serve.ts');

    expect(loaded).toContain('miniflare');
  });
});
