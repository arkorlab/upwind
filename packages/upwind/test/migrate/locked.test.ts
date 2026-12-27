import { describe, expect, it } from 'vitest';

import {
  bunLocked,
  catalogRange,
  lockedVersion,
  npmLocked,
  pnpmLocked,
  yarnLocked,
} from '../../src/migrate/locked.ts';
import { admitsVersion, namesVersions } from '../../src/migrate/versions.ts';
import { written } from './fixtures.ts';

/** The version of `next` a project has by its lockfile, as each package manager writes one. */

const STORE = { name: 'next', app: 'store', importer: 'apps/store', declared: 'catalog:' };
const ALONE = { name: 'next', app: 'shop', importer: '.', declared: '^16.4.0' };

const PNPM = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true

catalogs:
  default:
    next:
      specifier: ^16.5.0
      version: 16.5.3

importers:

  .:
    devDependencies:
      turbo:
        specifier: 2.0.0
        version: 2.0.0

  apps/admin:
    dependencies:
      next:
        specifier: 16.4.6
        version: 16.4.6(react-dom@19.3.1(react@19.3.1))(react@19.3.1)

  'apps/store':
    dependencies:
      '@acme/next':
        specifier: workspace:*
        version: link:../../packages/next
      next:
        specifier: 'catalog:'
        version: 16.5.3(react-dom@19.3.1(react@19.3.1))(react@19.3.1)

packages:

  next@16.4.6:
    resolution: {integrity: sha512-a}
`;

describe('a version a lockfile holds', () => {
  it('is the app’s own importer’s in pnpm-lock.yaml, not another app’s', () => {
    expect(pnpmLocked(PNPM, STORE)).toBe('16.5.3');
    expect(pnpmLocked(PNPM, { ...STORE, importer: 'apps/admin' })).toBe('16.4.6');
    expect(pnpmLocked(PNPM.replaceAll('\n', '\r\n'), STORE)).toBe('16.5.3');
    expect(pnpmLocked(PNPM, ALONE)).toBeUndefined();
    expect(pnpmLocked(PNPM, { ...STORE, importer: 'clients/store' })).toBeUndefined();
  });

  it('is at the top of a pnpm-lock.yaml written before importers were, and in its second document', () => {
    const old = `lockfileVersion: '6.0'\n\ndependencies:\n  next:\n    specifier: ^16.4.0\n    version: 16.4.6(react@19.3.1)\n`;

    expect(pnpmLocked(old, ALONE)).toBe('16.4.6');
    expect(pnpmLocked(old, STORE)).toBeUndefined();
    expect(
      pnpmLocked(`---\nimporters:\n\n  .:\n    configDependencies: {}\n\n---\n${PNPM}`, STORE),
    ).toBe('16.5.3');
  });

  it('is the app’s own copy in package-lock.json, else the hoisted one', () => {
    const lock = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        'node_modules/next': { version: '16.5.3' },
        'apps/store/node_modules/next': { version: '16.4.6' },
      },
    });

    expect(npmLocked(lock, STORE)).toBe('16.4.6');
    expect(npmLocked(lock, ALONE)).toBe('16.5.3');
    expect(npmLocked('{ not json', ALONE)).toBeUndefined();
    expect(npmLocked('{}', ALONE)).toBeUndefined();
  });

  it('is the app’s own copy in bun.lock, else the shared one', () => {
    const lock = `{
  "lockfileVersion": 1,
  "packages": {
    "next": ["next@16.5.3", "", { "dependencies": {} }, "sha512-a"],
    "store/next": ["next@16.4.6", "", {}, "sha512-b"],
  },
}
`;

    expect(bunLocked(lock, STORE)).toBe('16.4.6');
    expect(bunLocked(lock, ALONE)).toBe('16.5.3');
    expect(bunLocked('{}\n', ALONE)).toBeUndefined();
  });

  it('is the entry the declared range names in yarn.lock, of Yarn 1 or later', () => {
    const classic = `# yarn lockfile v1\n\n\n"@next/env@16.5.3":\n  version "16.5.3"\n\nnext@16.4.6, next@^16.4.0:\n  version "16.4.6"\n  resolved "https://registry.yarnpkg.com/next"\n\nnext@^16.5.0:\n  version "16.5.3"\n`;
    const berry = `__metadata:\n  version: 8\n\n"next@npm:16.5.3, next@npm:^16.4.0":\n  version: 16.5.3\n  resolution: "next@npm:16.5.3"\n`;

    expect(yarnLocked(classic, ALONE)).toBe('16.4.6');
    // Two versions, and nothing says which is the app's: neither is named.
    expect(yarnLocked(classic, { ...ALONE, declared: 'latest' })).toBeUndefined();
    expect(yarnLocked(berry, ALONE)).toBe('16.5.3');
    expect(yarnLocked(berry, { ...ALONE, declared: 'catalog:' })).toBe('16.5.3');
  });

  it('is read from the first lockfile that says it, by the app’s place under it', async () => {
    const dir = written({ 'pnpm-lock.yaml': PNPM, 'apps/store/package.json': '{}' });

    await expect(
      lockedVersion(`${dir}/apps/store`, ['pnpm-lock.yaml', '../../pnpm-lock.yaml'], STORE),
    ).resolves.toStrictEqual({ version: '16.5.3', from: '../../pnpm-lock.yaml' });
    await expect(lockedVersion(dir, ['bun.lockb'], ALONE)).resolves.toBeUndefined();
  });
});

describe('the range a catalog gives', () => {
  it('is found where pnpm, Yarn and Bun keep their catalogs', async () => {
    const pnpm = written({
      'pnpm-workspace.yaml':
        "catalog:\n  next: ^16.5.0\ncatalogs:\n  next15:\n    next: '15.5.2'\n",
    });
    const yarn = written({ '.yarnrc.yml': 'catalog:\n  next: 16.5.3\n' });
    const bun = written({
      'package.json': JSON.stringify({
        workspaces: { packages: ['apps/*'], catalogs: { web: { next: '16.4.6' } } },
      }),
    });

    await expect(catalogRange(pnpm, 'pnpm', 'next', 'catalog:')).resolves.toBe('^16.5.0');
    await expect(catalogRange(pnpm, 'pnpm', 'next', 'catalog:default')).resolves.toBe('^16.5.0');
    await expect(catalogRange(pnpm, 'pnpm', 'next', 'catalog:next15')).resolves.toBe('15.5.2');
    await expect(catalogRange(yarn, 'yarn', 'next', 'catalog:')).resolves.toBe('16.5.3');
    await expect(catalogRange(bun, 'bun', 'next', 'catalog:web')).resolves.toBe('16.4.6');
    await expect(catalogRange(pnpm, 'pnpm', 'next', 'catalog:next16')).resolves.toBeUndefined();
    await expect(catalogRange(pnpm, 'pnpm', 'next', '^16.0.0')).resolves.toBeUndefined();
  });

  it('is the project’s own package manager’s, not one another left beside it', async () => {
    const dir = written({
      'pnpm-workspace.yaml': 'catalog:\n  next: ^15.5.0\n',
      'package.json': JSON.stringify({ workspaces: { catalog: { next: '^16.5.0' } } }),
    });

    await expect(catalogRange(dir, 'bun', 'next', 'catalog:')).resolves.toBe('^16.5.0');
    await expect(catalogRange(dir, 'pnpm', 'next', 'catalog:')).resolves.toBe('^15.5.0');
    await expect(catalogRange(dir, 'yarn', 'next', 'catalog:')).resolves.toBeUndefined();
    await expect(catalogRange(dir, 'npm', 'next', 'catalog:')).resolves.toBeUndefined();
  });
});

describe('a range that names a version', () => {
  it('lets a version through, or does not', () => {
    for (const [range, version] of [
      ['^16.5.0', '16.5.3'],
      ['16.5.3', '16.5.3'],
      ['>=16 <17', '16.6.0-canary.4'],
      ['15.x || 16.x', '16.2.0'],
      ['16.6.0-canary.21', '16.6.0-canary.21'],
    ] as const) {
      expect(admitsVersion(range, version)).toBe(true);
    }
    for (const [range, version] of [
      ['^16.5.0', '15.5.2'],
      ['~16.4.0', '16.5.3'],
      ['16.5.2', '16.5.3'],
      ['<16.5.3', '16.5.3'],
      ['16.6.0-canary.20', '16.6.0-canary.21'],
    ] as const) {
      expect(admitsVersion(range, version)).toBe(false);
    }
  });

  it('is told apart from a tag, a protocol and any version at all', () => {
    for (const range of ['16.5.3', '^16.2', '>= 16.2 <17', '16.x || 17.*', 'v16', '16.6.0-rc.1']) {
      expect(namesVersions(range)).toBe(true);
    }
    for (const range of ['latest', 'canary', '*', '', 'catalog:next16', 'workspace:^16', 'x']) {
      expect(namesVersions(range)).toBe(false);
    }
  });
});
