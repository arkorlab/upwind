import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { Blocker } from '../../src/migrate/blockers.ts';
import { type Fixture, OPEN_NEXT, PLAIN, UNSUPPORTED, written } from './fixtures.ts';

/**
 * What `upwind migrate --json` says of a directory someone may well start in that is not a Next.js
 * app it can migrate: which reason, whose decision it is, and what follows — with nothing written.
 */

const CLI = path.join(import.meta.dirname, '../../src/cli.ts');

const { version: VERSION } = JSON.parse(
  readFileSync(path.join(import.meta.dirname, '../../package.json'), 'utf8'),
) as { readonly version: string };

interface Report {
  readonly ok: boolean;
  readonly blocked?: string;
  readonly blockers?: readonly Blocker[];
  readonly next?: readonly string[];
  readonly deployPlan?: { readonly command: string };
  readonly changes?: readonly { readonly file: string }[];
  readonly applied?: boolean;
  readonly project: {
    readonly workspaceApps: readonly string[];
    readonly next: { readonly support: string; readonly note: string };
    readonly manager: { readonly name: string; readonly otherLockfiles: readonly string[] };
  };
}

/** Every file below a directory, with its text. */
function treeOf(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .map((file) => [path.relative(dir, file), readFileSync(file, 'utf8')]),
  );
}

/** `upwind migrate --apply --json` run in the directory, which has to leave it as it was if stopped. */
function migrated(
  dir: string,
  ...given: string[]
): { readonly status: number | null; readonly report: Report } {
  const before = treeOf(dir);
  const result = spawnSync(process.execPath, [CLI, 'migrate', ...given, '--apply', '--json'], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, UPWIND_TELEMETRY_DISABLED: '1' },
  });
  if (result.status !== 0) {
    expect(treeOf(dir)).toStrictEqual(before);
  }
  return { status: result.status, report: JSON.parse(result.stdout) as Report };
}

const json = (value: unknown): string => `${JSON.stringify(value, undefined, 2)}\n`;
const app = (name: string, next: string): string =>
  json({ name, scripts: { build: 'next build' }, dependencies: { next } });
const ROOT = json({ name: 'acme', private: true });

/** The text as a Windows checkout has it. */
function crlf(text = ''): string {
  return text.replaceAll('\n', '\r\n');
}

/** The app without its `node_modules`, as a fresh clone has it. */
function uninstalled(fixture: Fixture): Fixture {
  return Object.fromEntries(
    Object.entries(fixture).filter(([file]) => !file.startsWith('node_modules/')),
  );
}

describe('`upwind migrate` in a directory that is no app', () => {
  it('says so of an empty directory, and leaves it empty', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'upwind-empty-'));
    const { status, report } = migrated(dir);

    expect(status).toBe(1);
    expect(report).toMatchObject({ ok: false, applied: false, next: [] });
    expect(report.blockers).toMatchObject([{ code: 'not-an-app', apps: [], needsDecision: true }]);
    expect(report.blocked).toBe(report.blockers?.[0]?.message);
  });

  it('names the one app below a package.json without Next.js, as the command to run', () => {
    const dir = written({ 'package.json': ROOT, 'web/package.json': app('web', '16.5.3') });
    const { status, report } = migrated(dir);

    expect(status).toBe(1);
    expect(report.next).toStrictEqual([`npx upwind@${VERSION} migrate web`]);
    expect(report.blockers).toMatchObject([
      { code: 'not-an-app', apps: ['web'], needsDecision: false },
    ]);
  });

  it('names an app whatever its folder is called, with nothing in it a shell would run', () => {
    const dir = written({
      'package.json': ROOT,
      "it's $(id)/package.json": app('web', '16.5.3'),
    });

    expect(migrated(dir).report.next).toStrictEqual([
      String.raw`npx upwind@${VERSION} migrate 'it'\''s $(id)'`,
    ]);
  });

  it('says to go into the app it was given before what follows', () => {
    const dir = written(
      Object.fromEntries(Object.entries(PLAIN).map(([file, text]) => [`web/${file}`, text])),
    );
    const { status, report } = migrated(dir, 'web');

    expect(status).toBe(0);
    expect(report.next?.slice(0, 2)).toStrictEqual(['cd web', 'pnpm install']);
  });

  it('takes an app that has Next.js from its workspace’s root and no config, and no other package', () => {
    const dir = written({
      'package.json': ROOT,
      'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n",
      'node_modules/next/package.json': json({ name: 'next', version: '16.5.3' }),
      'apps/web/package.json': json({ name: 'web', scripts: { build: 'next build "."' } }),
      'apps/web/app/package.json': json({ type: 'module' }),
      'apps/web/app/(shop)/page.tsx': '',
      'apps/map/package.json': json({ name: 'map', scripts: { build: 'next build' } }),
      'apps/map/app/sitemap.ts': '',
      'apps/status/package.json': json({ name: 'status', scripts: { build: 'next build' } }),
      'apps/status/pages/api/unit.test.ts': '',
      'packages/ui/package.json': json({ name: 'ui', scripts: { build: 'tsc' } }),
      'packages/ui/src/app/index.ts': '',
    });

    expect(migrated(path.join(dir, 'packages/ui')).report.blockers).toMatchObject([
      { code: 'not-an-app' },
    ]);
    expect(migrated(path.join(dir, 'apps/web')).status).toBe(0);
    expect(migrated(path.join(dir, 'apps/map')).status).toBe(0);
    expect(migrated(path.join(dir, 'apps/status')).status).toBe(0);
  });

  it('takes such an app before anything is installed, by what its workspace’s root declares', () => {
    const dir = written({
      'package.json': json({ name: 'acme', devDependencies: { next: '^16.4.0' } }),
      'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n",
      'pnpm-lock.yaml':
        "lockfileVersion: '9.0'\nimporters:\n  .:\n    devDependencies:\n      next:\n        specifier: ^16.4.0\n        version: 16.5.3(react@19.3.1)\n",
      'apps/web/package.json': json({ name: 'web', scripts: { build: 'next build' } }),
      'apps/web/app/page.tsx': '',
      'packages/ui/package.json': json({ name: 'ui', scripts: { build: 'tsc' } }),
    });

    const { status, report } = migrated(path.join(dir, 'apps/web'));

    expect(status).toBe(0);
    expect(JSON.stringify(report)).toContain('Next.js 16.5.3 (pnpm-lock.yaml)');
    expect(migrated(path.join(dir, 'packages/ui')).report.blockers).toMatchObject([
      { code: 'not-an-app' },
    ]);
  });

  it('finds the apps of a workspace that have Next.js from its root, and is none of them itself', () => {
    const dir = written({
      'package.json': json({
        name: 'acme',
        scripts: { build: 'turbo run build' },
        devDependencies: { next: '16.5.3' },
      }),
      'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n  - 'tools/*'\n",
      'src/app/index.ts': '',
      'src/app/sitemap.test.ts': '',
      'src/app/page.unit.test.tsx': '',
      'pages/kit/package.json': json({ name: 'kit' }),
      'pages/kit/button.tsx': '',
      'node_modules/next/package.json': json({ name: 'next', version: '16.5.3' }),
      'apps/store/package.json': app('store', '16.5.3'),
      'apps/admin/package.json': json({ name: 'admin', scripts: { build: 'next build' } }),
      'apps/admin/src/pages/index.tsx': '',
      'tools/build/package.json': json({
        name: 'build',
        scripts: { build: 'next build ../../apps/store', version: 'next --version' },
      }),
    });

    expect(migrated(dir).report.blockers).toMatchObject([
      { code: 'not-an-app', apps: ['apps/admin', 'apps/store'], needsDecision: true },
    ]);
    expect(migrated(path.join(dir, 'tools/build')).report.blockers).toMatchObject([
      { code: 'not-an-app' },
    ]);
  });

  it('names the one app of a workspace', () => {
    const dir = written({
      'package.json': ROOT,
      'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n",
      'apps/store/package.json': app('store', '16.5.3'),
      'packages/ui/package.json': json({ name: 'ui' }),
    });

    expect(migrated(dir).report.next).toStrictEqual([`npx upwind@${VERSION} migrate apps/store`]);
  });

  it('lists several apps and chooses none', () => {
    const dir = written({
      'package.json': ROOT,
      'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n",
      'apps/store/package.json': app('store', '16.5.3'),
      'apps/admin/package.json': app('admin', '16.5.3'),
    });
    const { report } = migrated(dir);

    expect(report.next).toStrictEqual([]);
    expect(report.blockers).toMatchObject([
      { code: 'not-an-app', apps: ['apps/admin', 'apps/store'], needsDecision: true },
    ]);
    expect(report.blocked).toContain('there are 2 Next.js apps below it: choose one');
  });

  it('finds an app wherever the workspace keeps it, and none an install or a build wrote', () => {
    const dir = written({
      'package.json': ROOT,
      'pnpm-workspace.yaml': "packages:\n  - 'clients/**'\n",
      'clients/eu/store/package.json': app('store', '16.5.3'),
      'clients/eu/store/examples/package.json': app('example', '16.5.3'),
      'node_modules/thing/package.json': app('thing', '16.5.3'),
      'dist/app/package.json': app('built', '16.5.3'),
      '.cache/app/package.json': app('cached', '16.5.3'),
    });

    expect(migrated(dir).report.project.workspaceApps).toStrictEqual(['clients/eu/store']);
  });
});

describe('`upwind migrate` on a Next.js it cannot take', () => {
  it('leaves the upgrade of an unsupported Next.js to the owner', () => {
    const { status, report } = migrated(written(UNSUPPORTED));

    expect(status).toBe(1);
    expect(report.next).toStrictEqual([]);
    expect(report.blockers).toMatchObject([
      {
        code: 'next-unsupported',
        found: '15.3.4',
        supported: '16.2 to 16.x',
        needsDecision: true,
      },
    ]);
  });

  it('gives every reason at once', () => {
    const { report } = migrated(
      written({ ...UNSUPPORTED, '.nvmrc': '20\n', 'wrangler.jsonc': '{ "name": ' }),
    );

    expect(report.blockers?.map(({ code }) => code)).toStrictEqual([
      'next-unsupported',
      'node-pin-unsupported',
      'wrangler-unreadable',
    ]);
  });

  it('counts the reasons by their codes alone', () => {
    const dir = written({ 'package.json': app('acme-secret-name', '15.5.2') });
    const { stderr } = spawnSync(process.execPath, [CLI, 'migrate'], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        NODE_ENV: 'test',
        PATH: process.env['PATH'],
        UPWIND_TELEMETRY_CONFIG_DIR: dir,
        UPWIND_TELEMETRY_DEBUG: '1',
      },
    });

    expect(stderr).toMatch(/"blocker_codes":\s*\[\s*"next-unsupported"\s*\]/u);
    expect(stderr).not.toContain('acme-secret-name');
  });

  it('takes a catalog’s Next.js from the lockfile, and from the catalog before there is one', () => {
    const workspace: Fixture = {
      'package.json': ROOT,
      'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\ncatalog:\n  next: ^16.5.0\n",
      'apps/store/package.json': app('store', 'catalog:'),
    };
    const lock = (version: string): Fixture => {
      return {
        'pnpm-lock.yaml': `importers:\n\n  apps/store:\n    dependencies:\n      next:\n        specifier: 'catalog:'\n        version: ${version}(react@19.3.1)\n`,
      };
    };
    const at = (fixture: Fixture): Report =>
      migrated(path.join(written(fixture), 'apps/store')).report;

    expect(at({ ...workspace, ...lock('16.5.3') }).project.next).toMatchObject({
      support: 'supported',
      locked: { version: '16.5.3' },
    });
    expect(at(workspace).project.next).toMatchObject({ support: 'supported', catalog: '^16.5.0' });
    // The catalog was changed after the lockfile was written: an install brings what it asks for.
    expect(at({ ...workspace, ...lock('15.5.2') }).project.next).toMatchObject({
      support: 'supported',
      catalog: '^16.5.0',
    });
  });

  it.each([
    ['a Next.js since upgraded', '^16.5.0', '15.5.2', undefined],
    ['a Next.js since put back', '^15.5.0', '16.5.3', ['next-unsupported']],
    ['another canary since', '16.6.0-canary.21', '16.6.0-canary.20', undefined],
    ['no difference in a canary', '16.6.0-canary.21', '16.6.0-canary.21', undefined],
  ])('goes by the range where the lockfile is older than it: %s', (_, range, version, codes) => {
    const { report } = migrated(
      written({
        'package.json': app('shop', range),
        'package-lock.json': json({ packages: { 'node_modules/next': { version } } }),
      }),
    );

    expect(report.blockers?.map(({ code }) => code)).toStrictEqual(codes);
  });

  it('takes a version it cannot tell for no supported one', () => {
    for (const range of ['catalog:next16', 'latest', '*']) {
      const { status, report } = migrated(
        written({
          ...uninstalled(PLAIN),
          'package.json': app('shop', range),
          'pnpm-workspace.yaml': 'packages: []\n',
        }),
      );

      expect(status).toBe(1);
      expect(report.project.next.support).toBe('unknown');
      expect(report.blockers).toMatchObject([
        { code: 'next-unknown', found: range, needsDecision: false },
      ]);
    }
  });
});

describe('`upwind migrate` on an app it can take', () => {
  it('ends the next steps before anything that looks for an account, and plans a deploy apart', () => {
    const { status, report } = migrated(written(PLAIN));

    expect(status).toBe(0);
    expect(report.blockers).toBeUndefined();
    expect(report.next).toStrictEqual([
      'pnpm install',
      'pnpm upwind build',
      'pnpm upwind preview --check',
    ]);
    expect(report.deployPlan?.command).toBe('pnpm upwind deploy --dry-run');
  });

  it.each([
    [
      'its root names',
      { 'package.json': json({ name: 'acme', packageManager: 'yarn@4.9.0' }) },
      'yarn',
    ],
    ['its pnpm-workspace.yaml means', { 'package.json': ROOT }, 'pnpm'],
  ])('installs an app of a workspace with no lockfile with what %s', (_, root, manager) => {
    const dir = written({
      ...root,
      'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n",
      'apps/store/package.json': app('store', '16.5.3'),
    });

    expect(migrated(path.join(dir, 'apps/store')).report.project.manager.name).toBe(manager);
  });

  it('looks past a workspace’s root to the app below it, from a folder above both', () => {
    const dir = written({
      'shop/package.json': json({ workspaces: ['app'], devDependencies: { next: '16.5.3' } }),
      'shop/app/package.json': app('store', '16.5.3'),
    });

    expect(migrated(dir).report.next).toStrictEqual([`npx upwind@${VERSION} migrate shop/app`]);
  });

  it('goes by the catalog Bun keeps in a manifest, before there is a lockfile', () => {
    const dir = written({
      'package.json': json({ workspaces: { packages: ['apps/*'], catalog: { next: '^16.5.0' } } }),
      'apps/store/package.json': app('store', 'catalog:'),
    });
    const { report } = migrated(path.join(dir, 'apps/store'));

    expect(report.project.manager.name).toBe('bun');
    expect(report.blockers).toBeUndefined();
  });

  it('goes by Yarn’s settings, and its catalog, before there is a lockfile', () => {
    const { report } = migrated(
      written({
        'package.json': app('shop', 'catalog:'),
        '.yarnrc.yml': 'yarnPath: .yarn/releases/yarn-4.9.0.cjs\ncatalog:\n  next: ^16.5.0\n',
      }),
    );

    expect(report.project.manager.name).toBe('yarn');
    expect(report.blockers).toBeUndefined();
  });

  it('says which lockfile is another manager’s', () => {
    const { report } = migrated(written({ ...OPEN_NEXT, 'package-lock.json': '{}\n' }));

    expect(report.project.manager).toMatchObject({
      name: 'bun',
      otherLockfiles: ['package-lock.json'],
    });
  });

  it('writes CRLF files with CRLF, and into an empty config', () => {
    const dir = written({
      ...PLAIN,
      'package.json': crlf(PLAIN['package.json']),
      'next.config.ts': 'const nextConfig = {};\r\n\r\nexport default nextConfig;\r\n',
      '.gitignore': crlf(PLAIN['.gitignore']),
    });

    expect(migrated(dir).status).toBe(0);

    for (const file of ['package.json', 'next.config.ts', '.gitignore']) {
      expect(readFileSync(path.join(dir, file), 'utf8')).not.toMatch(/(?<!\r)\n/u);
    }

    expect(readFileSync(path.join(dir, 'next.config.ts'), 'utf8')).toBe(
      [
        "import { createRequire } from 'node:module';",
        '',
        'const nextConfig = {',
        "  ...(process.env.VERCEL ? {} : { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') }),",
        '};',
        '',
        'export default nextConfig;',
        '',
      ].join('\r\n'),
    );
  });
});
