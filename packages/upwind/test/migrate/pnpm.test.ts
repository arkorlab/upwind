import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { pnpmBuildsStep } from '../../src/migrate/pnpm.ts';
import { readProject } from '../../src/migrate/project.ts';
import { type Fixture, MONOREPO, PLAIN, VERCEL, written } from './fixtures.ts';

/**
 * What an app installed with pnpm is told about the build scripts upwind brings: pnpm 11 and later
 * stop an install at one nobody answered (`ERR_PNPM_IGNORED_BUILDS`), so migrate names the answers
 * its settings lack — and nothing where they are there, or pnpm is not what installs the app.
 */

async function stepFor(fixture: Fixture, app = '.'): Promise<string | undefined> {
  const dir = path.join(written(fixture), app);
  return await pnpmBuildsStep(dir, await readProject(dir));
}

const BOTH = 'packages: []\n\nallowBuilds:\n  esbuild: true\n  workerd: false\n';

describe('the build scripts migrate tells a pnpm app to answer', () => {
  it('asks for a pnpm-workspace.yaml where there is none, with both answers', async () => {
    const step = await stepFor(PLAIN);

    expect(step).toContain(
      'create pnpm-workspace.yaml with `packages: []` and, under `allowBuilds:`, `esbuild: true` and `workerd: false`',
    );
    expect(step).toMatch(/^before you install: pnpm 11 and later stop an install/u);
  });

  it('asks for nothing where the settings answer both, in allowBuilds or in the lists pnpm 10 read', async () => {
    const lists =
      'packages: []\nonlyBuiltDependencies:\n  - esbuild\nignoredBuiltDependencies:\n  - workerd\n';
    const manifest = JSON.parse(PLAIN['package.json'] ?? '{}') as Record<string, unknown>;
    const inManifest = {
      ...PLAIN,
      'package.json': JSON.stringify({
        ...manifest,
        pnpm: { onlyBuiltDependencies: ['esbuild'], ignoredBuiltDependencies: ['workerd'] },
      }),
    };

    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': BOTH })).resolves.toBeUndefined();
    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': lists })).resolves.toBeUndefined();
    await expect(stepFor(inManifest)).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': 'dangerouslyAllowAllBuilds: true\n' }),
    ).resolves.toBeUndefined();
  });

  it('names only the answer that is missing, in the file there is', async () => {
    const step = await stepFor({
      ...PLAIN,
      'pnpm-workspace.yaml': "packages: []\nallowBuilds:\n  esbuild: true\n  'sharp': false\n",
    });

    expect(step).toContain(
      'add `workerd: false` under `allowBuilds:` in pnpm-workspace.yaml (adding `allowBuilds:` only if it has none)',
    );
    expect(step).not.toContain('`esbuild: true`');
  });

  it("names the workspace's own pnpm-workspace.yaml for an app inside one", async () => {
    await expect(stepFor(MONOREPO, 'apps/web')).resolves.toContain(
      `in ${path.join('..', '..', 'pnpm-workspace.yaml')}`,
    );
  });

  it('asks nothing of an app another package manager installs', async () => {
    await expect(stepFor(VERCEL)).resolves.toBeUndefined();
  });
});
