import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { pnpmBuildsStep } from '../../src/migrate/pnpm.ts';
import { readProject } from '../../src/migrate/project.ts';
import { type Fixture, MONOREPO, PLAIN, VERCEL, written } from './fixtures.ts';

/**
 * What an app installed with pnpm is told about the build scripts upwind brings: pnpm 11 and later
 * stop an install at one nobody answered (`ERR_PNPM_IGNORED_BUILDS`), so migrate names the answers
 * its settings lack — and nothing where they are there, or pnpm is not what installs the app.
 *
 * What counts as an answer, and which files pnpm stops at, is what pnpm 10.28.0, 11.29.1 and
 * 12.18.0 did with each of these files and a dependency on esbuild.
 */

const SETTINGS = 'pnpm-workspace.yaml';

async function stepFor(fixture: Fixture, app = '.'): Promise<string | undefined> {
  const dir = path.join(written(fixture), app);
  return await pnpmBuildsStep(dir, await readProject(dir));
}

/** What `PLAIN` is told with `yaml` for its settings. */
async function stepWith(yaml: string): Promise<string | undefined> {
  return await stepFor({ ...PLAIN, [SETTINGS]: yaml });
}

/** `fixture` with its manifest's fields, or those of the one at `manifest`, set to `fields`. */
function withFields(
  fixture: Fixture,
  fields: Readonly<Record<string, unknown>>,
  manifest = 'package.json',
): Fixture {
  const held = JSON.parse(fixture[manifest] ?? '{}') as Record<string, unknown>;
  return { ...fixture, [manifest]: JSON.stringify({ ...held, ...fields }) };
}

const BOTH = 'packages: []\n\nallowBuilds:\n  esbuild: true\n  workerd: false\n';
const LISTS =
  'packages: []\nonlyBuiltDependencies:\n- esbuild\nignoredBuiltDependencies:\n  - workerd\n';
const ASKS_BOTH =
  'set `esbuild: true` and `workerd: false` under `allowBuilds:` in pnpm-workspace.yaml (adding `allowBuilds:` only if it has none)';

/** `MONOREPO` with the lists for its settings, its root pinned to pnpm `root` and its app to `own`. */
function pinned(root: string, own: string): Fixture {
  const rooted = withFields(MONOREPO, { packageManager: root });
  return {
    ...withFields(rooted, { packageManager: own }, 'apps/web/package.json'),
    [SETTINGS]: LISTS.replace('packages: []', 'packages:\n  - apps/*'),
  };
}

describe('the build scripts migrate tells a pnpm app to answer', () => {
  it('asks for a pnpm-workspace.yaml where there is none, with both answers', async () => {
    const step = await stepFor(PLAIN);

    expect(step).toContain(
      'create pnpm-workspace.yaml with `packages: []` and, under `allowBuilds:`, `esbuild: true` and `workerd: false`',
    );
    expect(step).toMatch(/^before you install: pnpm 11 and later stop an install/u);
  });

  it.each([
    ['a block', BOTH],
    ['CRLF line ends', BOTH.replaceAll('\n', '\r\n')],
    ['comments', '# a\nallowBuilds: # b\n# c\n  esbuild: true # d\n\n  # e\n  workerd: false\n'],
    ['flow style', 'packages: []\nallowBuilds: { "esbuild": true, \'workerd\': false }\n'],
    ['a document marker', `---\n${BOTH}`],
    ['an alias', 'x: &a { esbuild: true, workerd: false }\nallowBuilds: *a\n'],
    ['a merge key', 'x: &a\n  esbuild: true\nallowBuilds:\n  <<: *a\n  workerd: false\n'],
    ['every build allowed', 'packages: []\ndangerouslyAllowAllBuilds: true\n'],
  ])('asks for nothing where the settings answer both, written with %s', async (_, yaml) => {
    await expect(stepWith(yaml)).resolves.toBeUndefined();
  });

  it.each([
    ['nothing', ''],
    ['null', 'null\n'],
    ['a null allowBuilds', 'packages: []\nallowBuilds:\n'],
    ['a list for allowBuilds', 'allowBuilds:\n  - esbuild\n  - workerd\n'],
    [
      "pnpm's own placeholder",
      'allowBuilds:\n  esbuild: set this to true or false\n  workerd: set this to true or false\n',
    ],
    ['strings', "allowBuilds: { esbuild: 'true', workerd: !!str false }\n"],
    ['YAML 1.1’s other booleans', '%YAML 1.1\n---\nallowBuilds: { esbuild: yes, workerd: no }\n'],
    ['another version alone', 'allowBuilds:\n  esbuild@0.1.0: true\n  workerd@1.0.0: false\n'],
    ['a string for a list', 'onlyBuiltDependencies: esbuild\nignoredBuiltDependencies: workerd\n'],
    ['the names in a list that answers nothing', 'packages:\n  - esbuild\n  - workerd\n'],
    ['the answers under another key', `catalogs:\n  ${BOTH.replaceAll('\n', '\n  ')}\n`],
    ['every build refused', 'dangerouslyAllowAllBuilds: false\n'],
  ])('asks for both where the settings hold %s', async (_, yaml) => {
    await expect(stepWith(yaml)).resolves.toContain(ASKS_BOTH);
  });

  it('names only the answer that is missing, in the file there is', async () => {
    const step = await stepWith("packages: []\nallowBuilds:\n  esbuild: true\n  'sharp': false\n");

    expect(step).toContain(
      'set `workerd: false` under `allowBuilds:` in pnpm-workspace.yaml (adding `allowBuilds:` only if it has none)',
    );
    expect(step).not.toContain('`esbuild: true`');
  });

  it.each([
    ['a syntax error', 'allowBuilds: { esbuild: true\n'],
    ['a key said twice', `${BOTH}allowBuilds:\n  esbuild: false\n`],
    ['a second document', `${BOTH}---\nother: 1\n`],
    ['a list at the top', '- esbuild\n'],
    ['nesting too deep to follow', `${BOTH}x: ${'['.repeat(20_000)}${']'.repeat(20_000)}\n`],
  ])('says the settings could not be read, for %s, and what they have to say', async (_, yaml) => {
    const step = await stepWith(yaml);

    expect(step).toMatch(
      /^before you install: pnpm-workspace\.yaml could not be read as settings/u,
    );
    expect(step).toContain('`esbuild: true` and `workerd: false` under `allowBuilds:`');
  });

  it('says so of one that is there and is no file', async () => {
    const dir = written(PLAIN);
    mkdirSync(path.join(dir, SETTINGS));

    await expect(pnpmBuildsStep(dir, await readProject(dir))).resolves.toContain(
      'pnpm-workspace.yaml could not be read as settings',
    );
  });

  it.each([
    ['pnpm@10.28.0', undefined],
    ['pnpm@11.0.0', ASKS_BOTH],
    ['pnpm@12.18.0+sha512.abc', ASKS_BOTH],
    // None pinned: an app that has the lists runs a pnpm that reads them.
    [undefined, undefined],
  ])('counts the lists pnpm 10 read as its pin %s does', async (packageManager, asked) => {
    const lists = await stepFor({ ...withFields(PLAIN, { packageManager }), [SETTINGS]: LISTS });
    const inManifest = await stepFor({
      ...withFields(PLAIN, {
        packageManager,
        pnpm: { onlyBuiltDependencies: ['esbuild'], ignoredBuiltDependencies: ['workerd'] },
      }),
      [SETTINGS]: 'packages: []\n',
    });

    expect([lists, inManifest].map((step) => step?.includes(ASKS_BOTH))).toStrictEqual(
      asked === undefined ? [undefined, undefined] : [true, true],
    );
  });

  it.each([
    [{ name: 'pnpm', version: '^11.0.0' }, 'pnpm@10.28.0', true],
    [[{ name: 'npm' }, { name: 'pnpm', version: '>=12' }], undefined, true],
    [{ name: 'pnpm', version: '>=10.28.0 <11' }, undefined, false],
    [{ name: 'pnpm', version: '<11' }, undefined, false],
    [{ name: 'pnpm', version: '<=12.18.0 >=11.0.0' }, undefined, true],
    [{ name: 'pnpm', version: '>= 11.0.0' }, undefined, true],
    [{ name: 'pnpm', version: '< 11' }, undefined, false],
    [{ name: 'pnpm', version: '<= 12.18.0 >= 11.0.0' }, undefined, true],
    // Either may run, and an app pnpm 11 installs would have answered under `allowBuilds` already.
    [{ name: 'pnpm', version: '>=10' }, undefined, false],
    [{ name: 'pnpm', version: '^10.28.0' }, undefined, false],
    [{ name: 'pnpm', version: '10.x', onFail: 'warn' }, undefined, false],
    [{ name: 'pnpm' }, 'pnpm@11.0.0', true],
    [{ name: 'npm', version: '11.0.0' }, 'pnpm@10.28.0', false],
  ])(
    'goes by the pnpm devEngines pins, %j, before packageManager’s %s',
    async (engine, own, asks) => {
      const fixture = withFields(PLAIN, {
        packageManager: own,
        devEngines: { packageManager: engine },
      });
      const step = await stepFor({ ...fixture, [SETTINGS]: LISTS });

      expect(step?.includes(ASKS_BOTH) ?? false).toBe(asks);
    },
  );

  it('asks nothing beside the neverBuiltDependencies pnpm 10 refuses an allowBuilds with', async () => {
    const never = 'packages: []\nneverBuiltDependencies: []\n';
    const step = async (packageManager: string) =>
      await stepFor({ ...withFields(PLAIN, { packageManager }), [SETTINGS]: never });

    await expect(step('pnpm@10.28.0')).resolves.toBeUndefined();
    await expect(step('pnpm@11.0.0')).resolves.toContain(ASKS_BOTH);
  });

  it("counts the lists of the workspace root's manifest, and none of the app's own", async () => {
    const pnpm = { onlyBuiltDependencies: ['esbuild', 'workerd'] };
    const app = 'apps/web';

    await expect(stepFor(withFields(MONOREPO, { pnpm }), app)).resolves.toBeUndefined();
    await expect(
      stepFor(withFields(MONOREPO, { pnpm }, `${app}/package.json`), app),
    ).resolves.toContain('`esbuild: true` and `workerd: false`');
  });

  it("goes by the manifest's list in place of the settings' of the same name", async () => {
    const pnpm = { onlyBuiltDependencies: [] };
    const fixture = withFields(PLAIN, { packageManager: 'pnpm@10.28.0', pnpm });

    await expect(stepFor({ ...fixture, [SETTINGS]: LISTS })).resolves.toContain(
      'set `esbuild: true` under',
    );
  });

  it("goes by the workspace root's pin before the app's own", async () => {
    const app = 'apps/web';

    await expect(stepFor(pinned('pnpm@11.0.0', 'pnpm@10.28.0'), app)).resolves.toContain('set ');
    await expect(stepFor(pinned('pnpm@10.28.0', 'pnpm@11.0.0'), app)).resolves.toBeUndefined();
  });

  it("names the workspace's own pnpm-workspace.yaml for an app inside one", async () => {
    await expect(stepFor(MONOREPO, 'apps/web')).resolves.toContain(
      `in ${path.join('..', '..', SETTINGS)}`,
    );
  });

  it('asks nothing of an app another package manager installs', async () => {
    await expect(stepFor(VERCEL)).resolves.toBeUndefined();
  });
});
