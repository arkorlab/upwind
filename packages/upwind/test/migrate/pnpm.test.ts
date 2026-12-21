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

  it('reads CRLF line endings in allowBuilds, lists, and dangerouslyAllowAllBuilds', async () => {
    const crlfAllowBuilds = BOTH.replaceAll('\n', '\r\n');
    const crlfLists =
      'packages: []\r\nonlyBuiltDependencies:\r\n  - esbuild\r\nignoredBuiltDependencies:\r\n  - workerd\r\n';
    const crlfAll = 'dangerouslyAllowAllBuilds: true\r\n';

    await expect(
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': crlfAllowBuilds }),
    ).resolves.toBeUndefined();
    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': crlfLists })).resolves.toBeUndefined();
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
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': commentedList }),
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

    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': unindented })).resolves.toBeUndefined();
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
    await expect(stepFor({ ...PLAIN, 'pnpm-workspace.yaml': flowList })).resolves.toBeUndefined();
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
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': anchoredList }),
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
      stepFor({ ...PLAIN, 'pnpm-workspace.yaml': indentedLists }),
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
});
