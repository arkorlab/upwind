import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

function withPackageManager(fixture: Fixture, packageManager: string | undefined): Fixture {
  const manifest = JSON.parse(fixture['package.json'] ?? '{}') as Record<string, unknown>;
  if (packageManager === undefined) {
    delete manifest['packageManager'];
  } else {
    manifest['packageManager'] = packageManager;
  }
  return { ...fixture, 'package.json': JSON.stringify(manifest) };
}

const PNPM10 = withPackageManager(PLAIN, 'pnpm@10.28.0');
const PNPM11 = withPackageManager(PLAIN, 'pnpm@11.0.0');
const PNPM_UNPINNED = withPackageManager(PLAIN, undefined);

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
    const manifest = JSON.parse(PNPM10['package.json'] ?? '{}') as Record<string, unknown>;
    const inManifest = {
      ...PNPM10,
      'package.json': JSON.stringify({
        ...manifest,
        pnpm: { onlyBuiltDependencies: ['esbuild'], ignoredBuiltDependencies: ['workerd'] },
      }),
    };

    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': BOTH })).resolves.toBeUndefined();
    await expect(stepFor({ ...PNPM10, 'pnpm-workspace.yaml': lists })).resolves.toBeUndefined();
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

  it('reads CRLF line endings in allowBuilds, lists, and dangerouslyAllowAllBuilds', async () => {
    const crlfAllowBuilds = BOTH.replaceAll('\n', '\r\n');
    const crlfLists =
      'packages: []\r\nonlyBuiltDependencies:\r\n  - esbuild\r\nignoredBuiltDependencies:\r\n  - workerd\r\n';
    const crlfAll = 'dangerouslyAllowAllBuilds: true\r\n';

    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': crlfAllowBuilds }),
    ).resolves.toBeUndefined();
    await expect(stepFor({ ...PNPM10, 'pnpm-workspace.yaml': crlfLists })).resolves.toBeUndefined();
    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': crlfAll })).resolves.toBeUndefined();
  });

  it('ignores column-0 and inline YAML comments without ending the active section', async () => {
    const commented = [
      'packages: []',
      'allowBuilds: # build script decisions',
      '  esbuild: true # needed for wrangler',
      '# workerd only copies a binary miniflare already finds',
      '  workerd: false',
      '',
    ].join('\n');
    const commentedList = [
      'packages: []',
      'onlyBuiltDependencies: # allowed scripts',
      '  - esbuild # bundler',
      '# ignored scripts below',
      '  - workerd # runtime',
      '',
    ].join('\n');
    const commentedAll = 'dangerouslyAllowAllBuilds: true # opt out of allowBuilds\n';
    const commentedOutAll = [
      'packages: []',
      '# dangerouslyAllowAllBuilds: true',
      'dangerouslyAllowAllBuilds: true-ish',
      '',
    ].join('\n');

    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': commented })).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PNPM10, 'pnpm-workspace.yaml': commentedList }),
    ).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': commentedAll }),
    ).resolves.toBeUndefined();
    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': commentedOutAll })).resolves.toContain(
      '`esbuild: true` and `workerd: false`',
    );
  });

  it('ignores unrelated lists and nested allowBuilds blocks', async () => {
    const unrelated = 'packages:\n  - esbuild\n  - workerd\n';
    const nested = 'other:\n  allowBuilds:\n    esbuild: true\n    workerd: false\n';
    const nestedAll = 'other:\n  dangerouslyAllowAllBuilds: true\n';

    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': unrelated })).resolves.toContain(
      '`esbuild: true` and `workerd: false`',
    );
    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': nested })).resolves.toContain(
      '`esbuild: true` and `workerd: false`',
    );
    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': nestedAll })).resolves.toContain(
      '`esbuild: true` and `workerd: false`',
    );
  });

  it('accepts unindented sequence items under *BuiltDependencies lists', async () => {
    const unindented =
      'packages: []\nonlyBuiltDependencies:\n- esbuild\nignoredBuiltDependencies:\n- workerd\n';

    await expect(
      stepFor({ ...PNPM10, 'pnpm-workspace.yaml': unindented }),
    ).resolves.toBeUndefined();
  });

  it('accepts single-line YAML flow syntax for allowBuilds and *BuiltDependencies', async () => {
    const flowMap = 'packages: []\nallowBuilds: { esbuild: true, workerd: false }\n';
    const compactDouble = 'packages: []\nallowBuilds: {"esbuild":true,"workerd":false}\n';
    const compactSingle = "packages: []\nallowBuilds: {'esbuild':true,'workerd':false}\n";
    const compactUnquoted = 'packages: []\nallowBuilds: {esbuild:true,workerd:false}\n';
    const flowList = 'packages: []\nonlyBuiltDependencies: [esbuild, workerd]\n';

    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': flowMap })).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': compactDouble }),
    ).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': compactSingle }),
    ).resolves.toBeUndefined();
    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': compactUnquoted })).resolves.toContain(
      '`esbuild: true` and `workerd: false`',
    );
    await expect(stepFor({ ...PNPM10, 'pnpm-workspace.yaml': flowList })).resolves.toBeUndefined();
  });

  it('accepts dangerouslyAllowAllBuilds wrapped onto the next indented line', async () => {
    const wrapped = 'dangerouslyAllowAllBuilds:\n  true\n';
    const wrappedComment = 'dangerouslyAllowAllBuilds:\n  # opt out\n  true\n';
    const wrappedFalse = 'dangerouslyAllowAllBuilds:\n  false\n';
    const nextSection = 'dangerouslyAllowAllBuilds:\npackages:\n  - true\n';

    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': wrapped })).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': wrappedComment }),
    ).resolves.toBeUndefined();
    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': wrappedFalse })).resolves.toContain(
      '`esbuild: true` and `workerd: false`',
    );
    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': nextSection })).resolves.toContain(
      '`esbuild: true` and `workerd: false`',
    );
  });

  it('accepts YAML anchors and tags on build settings headers', async () => {
    const anchoredList = [
      'onlyBuiltDependencies: &approved',
      '  - esbuild',
      'ignoredBuiltDependencies:',
      '  - workerd',
      '',
    ].join('\n');
    const anchoredMap = 'allowBuilds: &builds\n  esbuild: true\n  workerd: false\n';

    await expect(
      stepFor({ ...PNPM10, 'pnpm-workspace.yaml': anchoredList }),
    ).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': anchoredMap }),
    ).resolves.toBeUndefined();
  });

  it('tracks root indentation when the workspace YAML starts indented', async () => {
    const indentedLists = [
      '  onlyBuiltDependencies:',
      '    - esbuild',
      '  ignoredBuiltDependencies:',
      '    - workerd',
      '',
    ].join('\n');
    const indentedMap = '  allowBuilds:\n    esbuild: true\n    workerd: false\n';
    const indentedAll = '  dangerouslyAllowAllBuilds:\n    true\n';

    await expect(
      stepFor({ ...PNPM10, 'pnpm-workspace.yaml': indentedLists }),
    ).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': indentedMap }),
    ).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': indentedAll }),
    ).resolves.toBeUndefined();
  });

  it('preserves YAML tag semantics on dangerouslyAllowAllBuilds', async () => {
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': 'dangerouslyAllowAllBuilds: !!bool true\n' }),
    ).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': 'dangerouslyAllowAllBuilds: &a true\n' }),
    ).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': 'dangerouslyAllowAllBuilds: !!str true\n' }),
    ).resolves.toContain('`esbuild: true` and `workerd: false`');
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': 'dangerouslyAllowAllBuilds:\n  !!str true\n' }),
    ).resolves.toContain('`esbuild: true` and `workerd: false`');
    await expect(
      stepFor({
        ...PLAIN,
        'pnpm-workspace.yaml': 'dangerouslyAllowAllBuilds:\n  !!str\n  true\n',
      }),
    ).resolves.toContain('`esbuild: true` and `workerd: false`');
  });

  it('rejects multiline scalar continuations after true on dangerouslyAllowAllBuilds', async () => {
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': 'dangerouslyAllowAllBuilds:\n  true\n  story\n' }),
    ).resolves.toContain('`esbuild: true` and `workerd: false`');
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': 'dangerouslyAllowAllBuilds: true\n  story\n' }),
    ).resolves.toContain('`esbuild: true` and `workerd: false`');
    await expect(
      stepFor({
        ...PLAIN,
        'pnpm-workspace.yaml': 'dangerouslyAllowAllBuilds:\n  true\npackages: []\n',
      }),
    ).resolves.toBeUndefined();
  });

  it('keeps waiting across anchor-only and tag-only lines before wrapped true', async () => {
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': 'dangerouslyAllowAllBuilds:\n  &a\n  true\n' }),
    ).resolves.toBeUndefined();
    await expect(
      stepFor({
        ...PLAIN,
        'pnpm-workspace.yaml': 'dangerouslyAllowAllBuilds:\n  &a\n  !!bool\n  true\n',
      }),
    ).resolves.toBeUndefined();
  });

  it('ignores nested allowBuilds and dangerouslyAllowAllBuilds inside flow mappings after ---', async () => {
    const docFlowCatalog = [
      '--- {packages: [], catalogs: {',
      '  allowBuilds: { esbuild: ^0.25.0, workerd: ^1.20260601.0 }',
      '}}',
      '',
    ].join('\n');
    const docFlowAll = [
      '--- {packages: [], catalogs: {',
      '  dangerouslyAllowAllBuilds: true',
      '}}',
      '',
    ].join('\n');
    const blockFlowCatalog = [
      'packages: []',
      'catalogs: {',
      '  allowBuilds: { esbuild: ^0.25.0, workerd: ^1.20260601.0 }',
      '}',
      '',
    ].join('\n');

    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': docFlowCatalog })).resolves.toContain(
      '`esbuild: true` and `workerd: false`',
    );
    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': docFlowAll })).resolves.toContain(
      '`esbuild: true` and `workerd: false`',
    );
    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': blockFlowCatalog })).resolves.toContain(
      '`esbuild: true` and `workerd: false`',
    );
  });

  it('keeps reading build answers after plain scalars, package globs, quoted hashes, and block scalars', async () => {
    const bracketPath = [
      'virtualStoreDir: node_modules/.pnpm[cache',
      'allowBuilds:',
      '  esbuild: true',
      '  workerd: false',
      '',
    ].join('\n');
    const apostropheGlob = [
      'packages:',
      "  - apps/{team's-web,docs}",
      'allowBuilds:',
      '  esbuild: true',
      '  workerd: false',
      '',
    ].join('\n');
    const quotedHash = [
      'packages: ["apps/my #app"]',
      'allowBuilds:',
      '  esbuild: true',
      '  workerd: false',
      '',
    ].join('\n');
    const blockScalar = [
      'notes: |',
      '  [todo',
      'allowBuilds:',
      '  esbuild: true',
      '  workerd: false',
      '',
    ].join('\n');

    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': bracketPath }),
    ).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': apostropheGlob }),
    ).resolves.toBeUndefined();
    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': quotedHash })).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': blockScalar }),
    ).resolves.toBeUndefined();
  });

  it('preserves quoting and scalar continuations inside flow and block YAML', async () => {
    const quotedBracketInFlow = [
      '--- {',
      '  catalogs: {',
      '    note: "first',
      '      ]]end",',
      '    dangerouslyAllowAllBuilds: true',
      '  }',
      '}',
      '',
    ].join('\n');
    const bracketContinuation = 'dangerouslyAllowAllBuilds: true\n  [story]\n';
    const bracketContinuationBeforeKey =
      'dangerouslyAllowAllBuilds: true\n  [story]\npackages: []\n';

    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': quotedBracketInFlow }),
    ).resolves.toContain('`esbuild: true` and `workerd: false`');
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': bracketContinuation }),
    ).resolves.toContain('`esbuild: true` and `workerd: false`');
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': bracketContinuationBeforeKey }),
    ).resolves.toContain('`esbuild: true` and `workerd: false`');
  });

  it('accepts multiline root flow mappings, wrapped allowBuilds flow maps, and document properties on ---', async () => {
    const rootFlowAllowBuilds = [
      '--- {',
      '  packages: [],',
      '  allowBuilds: { esbuild: true, workerd: false }',
      '}',
      '',
    ].join('\n');
    const rootFlowAll = [
      '--- {',
      '  packages: [],',
      '  dangerouslyAllowAllBuilds: true',
      '}',
      '',
    ].join('\n');
    const wrappedAllowBuildsFlow = [
      'allowBuilds:',
      '  {',
      '    esbuild: true,',
      '    workerd: false',
      '  }',
      '',
    ].join('\n');
    const taggedDocStart = '--- !!map\n  dangerouslyAllowAllBuilds: true\n';
    const anchoredDocStart = '--- &root\n  allowBuilds:\n    esbuild: true\n    workerd: false\n';

    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': rootFlowAllowBuilds }),
    ).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': rootFlowAll }),
    ).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': wrappedAllowBuildsFlow }),
    ).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': taggedDocStart }),
    ).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': anchoredDocStart }),
    ).resolves.toBeUndefined();
  });

  it('preserves build answers when unrelated catalog aliases exceed the alias limit', async () => {
    const lines = [
      'catalog:',
      '  a: &v1 1.0.0',
      '  b: &v2 2.0.0',
      '  c: &v3 3.0.0',
      '  d: &v4 4.0.0',
      '  e: &v5 5.0.0',
      'catalogs:',
    ];
    for (let group = 1; group <= 6; group += 1) {
      lines.push(
        `  group${String(group)}:`,
        '    a: *v1',
        '    b: *v2',
        '    c: *v3',
        '    d: *v4',
        '    e: *v5',
      );
    }
    lines.push('allowBuilds:', '  esbuild: false', '  workerd: false', '');

    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': lines.join('\n') }),
    ).resolves.toBeUndefined();
  });

  it('reports unverified policy on excessive aliases inside allowBuilds, duplicate keys, and syntax errors', async () => {
    const excessiveInAllowBuilds = [
      'allowBuilds:',
      '  seed: &flag false',
      ...Array.from({ length: 26 }, (_, index) => `  pkg${String(index)}: *flag`),
      '  esbuild: false',
      '  workerd: false',
      '',
    ].join('\n');
    const duplicateAllowBuilds = [
      'allowBuilds:',
      '  sharp: false',
      'allowBuilds: { esbuild: true, workerd: false }',
      '',
    ].join('\n');
    const syntaxErrorWithRefusal = [
      'catalog: [1, 2',
      'allowBuilds:',
      '  esbuild: false',
      '  workerd: false',
      '',
    ].join('\n');

    for (const content of [excessiveInAllowBuilds, duplicateAllowBuilds, syntaxErrorWithRefusal]) {
      const step = await stepFor({ ...PLAIN, 'pnpm-workspace.yaml': content });

      expect(step).toContain('could not be parsed as valid YAML');
      expect(step).toContain('run upwind migrate again');
      expect(step).not.toContain('`esbuild: true`');
    }
  });

  it('treats marker-only empty documents and explicit null roots as unanswered workspaces', async () => {
    for (const markerOnly of ['---\n', '---\n# workspace settings\n']) {
      const step = await stepFor({ ...PLAIN, 'pnpm-workspace.yaml': markerOnly });

      expect(step).toContain(
        'add `esbuild: true` and `workerd: false` under `allowBuilds:` in pnpm-workspace.yaml',
      );
      expect(step).not.toContain('could not be parsed as valid YAML');
    }

    for (const explicitNull of ['null\n', '~\n', '--- !!null\n']) {
      const step = await stepFor({ ...PLAIN, 'pnpm-workspace.yaml': explicitNull });

      expect(step).toContain(
        'replace the null value in pnpm-workspace.yaml with `packages: []` and, under `allowBuilds:`, `esbuild: true` and `workerd: false`',
      );
    }

    for (const nonMapping of ['hello\n', '- esbuild\n']) {
      const step = await stepFor({ ...PLAIN, 'pnpm-workspace.yaml': nonMapping });

      expect(step).toContain('could not be parsed as valid YAML');
    }
  });

  it('treats allowBuilds placeholders and non-boolean values as undecided', async () => {
    const inlinePlaceholder = await stepFor({
      ...PLAIN,
      'pnpm-workspace.yaml':
        'allowBuilds: { esbuild: set this to true or false, workerd: false }\n',
    });

    expect(inlinePlaceholder).toContain(
      'replace the undecided entry under `allowBuilds:` in pnpm-workspace.yaml with `esbuild: true`',
    );
    expect(inlinePlaceholder).not.toContain('`workerd: false`');
    expect(inlinePlaceholder).not.toContain('add ');

    const quotedPlaceholders = await stepFor({
      ...PLAIN,
      'pnpm-workspace.yaml':
        'allowBuilds:\n  esbuild: "set this to true or false"\n  workerd: "set this to true or false"\n',
    });

    expect(quotedPlaceholders).toContain(
      'replace the undecided entries under `allowBuilds:` in pnpm-workspace.yaml with `esbuild: true` and `workerd: false`',
    );

    const mixed = await stepFor({
      ...PLAIN,
      'pnpm-workspace.yaml': 'allowBuilds: { esbuild: set this to true or false }\n',
    });

    expect(mixed).toContain(
      'replace the undecided entry under `allowBuilds:` in pnpm-workspace.yaml with `esbuild: true` and add `workerd: false` there',
    );

    for (const nonBool of [
      'allowBuilds: { esbuild: "true", workerd: false }\n',
      'allowBuilds: { esbuild: null, workerd: false }\n',
    ]) {
      const step = await stepFor({ ...PLAIN, 'pnpm-workspace.yaml': nonBool });

      expect(step).toContain(
        'replace the undecided entry under `allowBuilds:` in pnpm-workspace.yaml with `esbuild: true`',
      );
      expect(step).not.toContain('`workerd: false`');
    }
  });

  it('ignores legacy *BuiltDependencies lists when pnpm 11 or later is explicitly pinned', async () => {
    const inlineLists =
      'packages: []\nonlyBuiltDependencies: [esbuild]\nignoredBuiltDependencies: [workerd]\n';
    const blockLists =
      'packages: []\nonlyBuiltDependencies:\n  - esbuild\nignoredBuiltDependencies:\n  - workerd\n';
    const withManifestLists = (fixture: Fixture): Fixture => {
      const manifest = JSON.parse(fixture['package.json'] ?? '{}') as Record<string, unknown>;
      return {
        ...fixture,
        'package.json': JSON.stringify({
          ...manifest,
          pnpm: { onlyBuiltDependencies: ['esbuild'], ignoredBuiltDependencies: ['workerd'] },
        }),
      };
    };

    for (const fixture of [PNPM10, PNPM_UNPINNED]) {
      await expect(
        stepFor({ ...fixture, 'pnpm-workspace.yaml': inlineLists }),
      ).resolves.toBeUndefined();
      await expect(
        stepFor({ ...fixture, 'pnpm-workspace.yaml': blockLists }),
      ).resolves.toBeUndefined();
      await expect(stepFor(withManifestLists(fixture))).resolves.toBeUndefined();
    }

    const pnpm11Hash = withPackageManager(PLAIN, 'pnpm@11.0.0+sha512.deadbeef');
    for (const fixture of [PNPM11, pnpm11Hash, PLAIN]) {
      for (const candidate of [
        { ...fixture, 'pnpm-workspace.yaml': inlineLists },
        { ...fixture, 'pnpm-workspace.yaml': blockLists },
      ]) {
        const step = await stepFor(candidate);

        expect(step).toContain('`esbuild: true` and `workerd: false` under `allowBuilds:`');
      }

      const manifestStep = await stepFor(withManifestLists(fixture));

      expect(manifestStep).toContain(
        'create pnpm-workspace.yaml with `packages: []` and, under `allowBuilds:`, `esbuild: true` and `workerd: false`',
      );
    }

    const rootManifest = JSON.parse(MONOREPO['package.json'] ?? '{}') as Record<string, unknown>;
    const monorepoPnpm11: Fixture = {
      ...MONOREPO,
      'package.json': JSON.stringify({ ...rootManifest, packageManager: 'pnpm@11.0.0' }),
      'pnpm-workspace.yaml':
        "packages:\n  - 'apps/*'\nonlyBuiltDependencies: [esbuild]\nignoredBuiltDependencies: [workerd]\n",
    };

    const monorepoStep = await stepFor(monorepoPnpm11, 'apps/web');

    expect(monorepoStep).toContain(
      `add \`esbuild: true\` and \`workerd: false\` under \`allowBuilds:\` in ${path.join('..', '..', 'pnpm-workspace.yaml')}`,
    );
  });

  it('prefers the workspace root packageManager pin over a member pin', async () => {
    const rootManifest = JSON.parse(MONOREPO['package.json'] ?? '{}') as Record<string, unknown>;
    const appManifest = JSON.parse(MONOREPO['apps/web/package.json'] ?? '{}') as Record<
      string,
      unknown
    >;
    const legacyWorkspace = "packages:\n  - 'apps/*'\nneverBuiltDependencies: [esbuild, workerd]\n";

    const rootPnpm10AppPnpm11: Fixture = {
      ...MONOREPO,
      'package.json': JSON.stringify({ ...rootManifest, packageManager: 'pnpm@10.28.0' }),
      'apps/web/package.json': JSON.stringify({ ...appManifest, packageManager: 'pnpm@11.0.0' }),
      'pnpm-workspace.yaml': legacyWorkspace,
    };

    await expect(stepFor(rootPnpm10AppPnpm11, 'apps/web')).resolves.toBeUndefined();

    const rootPnpm11AppPnpm10: Fixture = {
      ...MONOREPO,
      'package.json': JSON.stringify({ ...rootManifest, packageManager: 'pnpm@11.0.0' }),
      'apps/web/package.json': JSON.stringify({ ...appManifest, packageManager: 'pnpm@10.28.0' }),
      'pnpm-workspace.yaml': legacyWorkspace,
    };

    await expect(stepFor(rootPnpm11AppPnpm10, 'apps/web')).resolves.toContain(
      `add \`esbuild: true\` and \`workerd: false\` under \`allowBuilds:\` in ${path.join('..', '..', 'pnpm-workspace.yaml')}`,
    );

    const rootUnpinnedAppPnpm11: Fixture = {
      ...MONOREPO,
      'apps/web/package.json': JSON.stringify({ ...appManifest, packageManager: 'pnpm@11.0.0' }),
      'pnpm-workspace.yaml': legacyWorkspace,
    };

    await expect(stepFor(rootUnpinnedAppPnpm11, 'apps/web')).resolves.toContain(
      `add \`esbuild: true\` and \`workerd: false\` under \`allowBuilds:\` in ${path.join('..', '..', 'pnpm-workspace.yaml')}`,
    );
  });

  it('reports non-mapping allowBuilds as unverified while handling null and empty allowBuilds', async () => {
    for (const nonMapping of [
      'allowBuilds: true\n',
      'allowBuilds: [esbuild, workerd]\n',
      'allowBuilds: "yes"\n',
    ]) {
      const step = await stepFor({ ...PLAIN, 'pnpm-workspace.yaml': nonMapping });

      expect(step).toContain('could not be parsed as valid YAML');
      expect(step).toContain('run upwind migrate again');
      expect(step).not.toContain('`esbuild: true`');
    }

    for (const explicitNull of [
      'allowBuilds: null\n',
      'allowBuilds: ~\n',
      'allowBuilds: !!null\n',
      'empty: &empty null\nallowBuilds: *empty\n',
    ]) {
      const step = await stepFor({ ...PLAIN, 'pnpm-workspace.yaml': explicitNull });

      expect(step).toContain(
        'replace the null `allowBuilds:` value in pnpm-workspace.yaml with a mapping containing `esbuild: true` and `workerd: false`',
      );
      expect(step).not.toContain('could not be parsed as valid YAML');
    }

    for (const emptyMap of ['allowBuilds:\n', 'allowBuilds: &ab\n']) {
      const step = await stepFor({ ...PLAIN, 'pnpm-workspace.yaml': emptyMap });

      expect(step).toContain('add `esbuild: true` and `workerd: false` under `allowBuilds:`');
      expect(step).not.toContain('could not be parsed as valid YAML');
    }
  });

  it('supports YAML merge keys inside allowBuilds', async () => {
    const inlineMerge = 'allowBuilds: { <<: { esbuild: false, workerd: false } }\n';
    const anchoredMerge = [
      'defaults: &defaults',
      '  esbuild: false',
      '  workerd: false',
      'allowBuilds:',
      '  <<: *defaults',
      '',
    ].join('\n');

    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': inlineMerge }),
    ).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': anchoredMerge }),
    ).resolves.toBeUndefined();

    const mergeWithPlaceholder = await stepFor({
      ...PLAIN,
      'pnpm-workspace.yaml': [
        'allowBuilds:',
        '  <<: { esbuild: false, workerd: false }',
        '  esbuild: set this to true or false',
        '',
      ].join('\n'),
    });

    expect(mergeWithPlaceholder).toContain(
      'replace the undecided entry under `allowBuilds:` in pnpm-workspace.yaml with `esbuild: true`',
    );
    expect(mergeWithPlaceholder).not.toContain('`workerd: false`');

    const inheritedPlaceholder = await stepFor({
      ...PLAIN,
      'pnpm-workspace.yaml': [
        'defaults: &defaults',
        '  esbuild: set this to true or false',
        '  workerd: false',
        'allowBuilds:',
        '  <<: *defaults',
        '',
      ].join('\n'),
    });

    expect(inheritedPlaceholder).toContain('add `esbuild: true` under `allowBuilds:`');
    expect(inheritedPlaceholder).not.toContain('replace the undecided entry');
    expect(inheritedPlaceholder).not.toContain('`workerd: false`');

    const invalidMerge = await stepFor({
      ...PLAIN,
      'pnpm-workspace.yaml': 'allowBuilds:\n  <<: 123\n',
    });

    expect(invalidMerge).toContain('could not be parsed as valid YAML');
  });

  it('resolves root YAML merge keys with YAML precedence and alias limits', async () => {
    const inlineRootLegacy = [
      '<<:',
      '  onlyBuiltDependencies:',
      '    - esbuild',
      '  ignoredBuiltDependencies:',
      '    - workerd',
      '',
    ].join('\n');
    const anchoredRootLegacy = [
      'defaults: &defaults',
      '  onlyBuiltDependencies:',
      '    - esbuild',
      '  ignoredBuiltDependencies:',
      '    - workerd',
      '<<: *defaults',
      '',
    ].join('\n');
    const anchoredRootAllowBuilds = [
      'defaults: &defaults',
      '  allowBuilds:',
      '    esbuild: false',
      '    workerd: false',
      '<<: *defaults',
      '',
    ].join('\n');

    await expect(
      stepFor({ ...PNPM10, 'pnpm-workspace.yaml': inlineRootLegacy }),
    ).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PNPM10, 'pnpm-workspace.yaml': anchoredRootLegacy }),
    ).resolves.toBeUndefined();
    await expect(
      stepFor({ ...PNPM11, 'pnpm-workspace.yaml': inlineRootLegacy }),
    ).resolves.toContain('`esbuild: true` and `workerd: false` under `allowBuilds:`');
    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': anchoredRootAllowBuilds }),
    ).resolves.toBeUndefined();

    const explicitOverride = [
      'defaults: &defaults',
      '  dangerouslyAllowAllBuilds: true',
      '<<: *defaults',
      'dangerouslyAllowAllBuilds: false',
      '',
    ].join('\n');

    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': explicitOverride })).resolves.toContain(
      '`esbuild: true` and `workerd: false`',
    );

    const sequencePrecedence = [
      'first: &first',
      '  dangerouslyAllowAllBuilds: true',
      'second: &second',
      '  dangerouslyAllowAllBuilds: false',
      '<<: [*second, *first]',
      '',
    ].join('\n');

    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': sequencePrecedence }),
    ).resolves.toContain('`esbuild: true` and `workerd: false`');

    const excessiveRootAliases = [
      'base: &base',
      '  packages: []',
      `<<: [${Array.from({ length: 26 }, () => '*base').join(', ')}]`,
      '',
    ].join('\n');

    for (const invalid of ['<<: 123\n', excessiveRootAliases]) {
      const step = await stepFor({ ...PLAIN, 'pnpm-workspace.yaml': invalid });

      expect(step).toContain('could not be parsed as valid YAML');
    }
  });

  it('handles aliased merge lists, aliased keys, alias-valued allowBuilds, and partial inheritance', async () => {
    const aliasedMergeListPartial = [
      'defaults: &defaults { allowBuilds: { esbuild: false } }',
      'sources: &sources [*defaults]',
      '<<: *sources',
      '',
    ].join('\n');
    const aliasedMergeListStep = await stepFor({
      ...PLAIN,
      'pnpm-workspace.yaml': aliasedMergeListPartial,
    });

    expect(aliasedMergeListStep).toContain(
      'add `workerd: false` to the inherited `allowBuilds:` mapping in pnpm-workspace.yaml (or add a top-level `allowBuilds:` block that includes any inherited entries too)',
    );
    expect(aliasedMergeListStep).not.toContain('`esbuild: true`');

    const aliasedMergeListComplete =
      'bases: &bases [{ allowBuilds: { esbuild: false, workerd: false } }]\n<<: *bases\n';

    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': aliasedMergeListComplete }),
    ).resolves.toBeUndefined();

    const aliasedMergeListExcessive = [
      'base: &base { packages: [] }',
      `sources: &sources [${Array.from({ length: 25 }, () => '*base').join(', ')}]`,
      '<<: *sources',
      '',
    ].join('\n');

    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': aliasedMergeListExcessive }),
    ).resolves.toContain('could not be parsed as valid YAML');

    const aliasedRootKeyOverride = [
      'key: &policy allowBuilds',
      'defaults: &defaults',
      '  allowBuilds:',
      '    esbuild: true',
      '    workerd: false',
      '<<: *defaults',
      '? *policy',
      ': {}',
      '',
    ].join('\n');

    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': aliasedRootKeyOverride }),
    ).resolves.toContain('add `esbuild: true` and `workerd: false` under `allowBuilds:`');

    const aliasedLocalAllowBuildsKey = [
      'name: &pkg esbuild',
      'allowBuilds:',
      '  ? *pkg',
      '  : decide later',
      '  workerd: false',
      '',
    ].join('\n');
    const aliasedLocalStep = await stepFor({
      ...PLAIN,
      'pnpm-workspace.yaml': aliasedLocalAllowBuildsKey,
    });

    expect(aliasedLocalStep).toContain(
      'replace the undecided entry under `allowBuilds:` in pnpm-workspace.yaml with `esbuild: true`',
    );
    expect(aliasedLocalStep).not.toContain('`workerd: false`');
  });

  it('handles alias-valued allowBuilds and partially inherited root-merged allowBuilds', async () => {
    await expect(
      stepFor({
        ...PLAIN,
        'pnpm-workspace.yaml': 'x: &a { esbuild: true, workerd: false }\nallowBuilds: *a\n',
      }),
    ).resolves.toBeUndefined();

    const incompleteAlias = await stepFor({
      ...PLAIN,
      'pnpm-workspace.yaml': 'x: &a { esbuild: true }\nallowBuilds: *a\n',
    });

    expect(incompleteAlias).toContain(
      'add `workerd: false` to the anchored mapping referenced by `allowBuilds:` in pnpm-workspace.yaml (or replace the `allowBuilds:` alias with a mapping that keeps its existing entries)',
    );
    expect(incompleteAlias).not.toContain('`esbuild: true`');

    const undecidedAlias = await stepFor({
      ...PLAIN,
      'pnpm-workspace.yaml': 'x: &a { esbuild: decide later, workerd: false }\nallowBuilds: *a\n',
    });

    expect(undecidedAlias).toContain(
      'replace the undecided entry in the anchored mapping referenced by `allowBuilds:` in pnpm-workspace.yaml with `esbuild: true`',
    );
    expect(undecidedAlias).not.toContain('`workerd: false`');

    const partialInherited = [
      'defaults: &d',
      '  allowBuilds:',
      '    workerd: false',
      '<<: *d',
      '',
    ].join('\n');
    const partialInheritedStep = await stepFor({
      ...PLAIN,
      'pnpm-workspace.yaml': partialInherited,
    });

    expect(partialInheritedStep).toContain(
      'add `esbuild: true` to the inherited `allowBuilds:` mapping in pnpm-workspace.yaml (or add a top-level `allowBuilds:` block that includes any inherited entries too)',
    );
    expect(partialInheritedStep).not.toContain('`workerd: false`');
  });

  it('requests replacement for undecided entries in inherited allowBuilds mappings', async () => {
    const inheritedNull =
      'defaults: &d { allowBuilds: { esbuild: null, workerd: false } }\n<<: *d\n';
    const inheritedSeq = [
      'bases: &bases',
      '  - allowBuilds: { esbuild: decide later, workerd: false }',
      '<<: *bases',
      '',
    ].join('\n');

    for (const content of [inheritedNull, inheritedSeq]) {
      const step = await stepFor({ ...PLAIN, 'pnpm-workspace.yaml': content });

      expect(step).toContain(
        'replace the undecided entry in the inherited `allowBuilds:` mapping in pnpm-workspace.yaml with `esbuild: true`',
      );
      expect(step).not.toContain('add `esbuild: true`');
      expect(step).not.toContain('`workerd: false`');
    }
  });

  it('rejects duplicate resolved keys and unresolved alias keys', async () => {
    const rootAliasFirst = [
      'key: &policy allowBuilds',
      '? *policy',
      ': { esbuild: false, workerd: false }',
      'allowBuilds: {}',
      '',
    ].join('\n');
    const rootAliasEmptyFirst = [
      'key: &key allowBuilds',
      '? *key',
      ': {}',
      'allowBuilds: { esbuild: false, workerd: false }',
      '',
    ].join('\n');
    const allowBuildsDup = [
      'k: &k esbuild',
      'allowBuilds:',
      '  ? *k',
      '  : false',
      '  esbuild: true',
      '  workerd: false',
      '',
    ].join('\n');
    const missingAliasKey = '*missing : 1\nallowBuilds: { esbuild: true }\n';

    for (const content of [rootAliasFirst, rootAliasEmptyFirst, allowBuildsDup, missingAliasKey]) {
      const step = await stepFor({ ...PLAIN, 'pnpm-workspace.yaml': content });

      expect(step).toContain('could not be parsed as valid YAML');
      expect(step).not.toContain('`esbuild: true`');
    }
  });

  it('uses core scalar semantics for %YAML 1.1 and scopes unresolved-tag rejection to policy nodes', async () => {
    const yaml11YesNo = '%YAML 1.1\n---\nallowBuilds: { esbuild: yes, workerd: no }\n';
    const yesNoStep = await stepFor({ ...PLAIN, 'pnpm-workspace.yaml': yaml11YesNo });

    expect(yesNoStep).toContain(
      'replace the undecided entries under `allowBuilds:` in pnpm-workspace.yaml with `esbuild: true` and `workerd: false`',
    );

    await expect(
      stepFor({
        ...PLAIN,
        'pnpm-workspace.yaml': '%YAML 1.1\n---\ndangerouslyAllowAllBuilds: !!bool true\n',
      }),
    ).resolves.toBeUndefined();

    const catalogTag = await stepFor({
      ...PLAIN,
      'pnpm-workspace.yaml':
        "catalog: { next: !custom '^16.0.0' }\nallowBuilds: { esbuild: true }\n",
    });

    expect(catalogTag).toContain('add `workerd: false` under `allowBuilds:`');
    expect(catalogTag).not.toContain('could not be parsed as valid YAML');

    for (const policyTag of [
      'allowBuilds: !policy { esbuild: false, workerd: false }\n',
      'allowBuilds: { esbuild: !custom false, workerd: false }\n',
    ]) {
      const step = await stepFor({ ...PLAIN, 'pnpm-workspace.yaml': policyTag });

      expect(step).toContain('could not be parsed as valid YAML');
    }
  });

  it('reports an unreadable pnpm-workspace.yaml as unverified instead of empty', async () => {
    const dir = written(PLAIN);
    const elsewhere = mkdtempSync(path.join(tmpdir(), 'upwind-pnpm-target-'));
    const target = path.join(elsewhere, 'pnpm-workspace.yaml');
    writeFileSync(target, BOTH);
    symlinkSync(target, path.join(dir, 'pnpm-workspace.yaml'));

    const step = await pnpmBuildsStep(dir, await readProject(dir));

    expect(step).toContain('could not be read');
    expect(step).toContain('run upwind migrate again');
    expect(step).not.toContain('`esbuild: true`');
  });
});
