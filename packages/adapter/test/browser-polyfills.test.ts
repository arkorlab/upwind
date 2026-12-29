import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import type { NextAdapter } from 'next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAdapter } from '../src/index.ts';

const alias = '../build/polyfills/polyfill-module';
const moduleFile = 'dist/build/polyfills/polyfill-module.js';
const targetFile = 'dist/shared/lib/modern-browserslist-target.js';
const nextRoot = path.dirname(createRequire(import.meta.url).resolve('next/package.json'));
const shim = './.arkor/browser-polyfills.mjs';

describe('the browser polyfill used by a Turbopack build', () => {
  type Hook = NonNullable<NextAdapter['modifyConfig']>;
  type Phase = Parameters<Hook>[1]['phase'];
  type Config = Parameters<Hook>[0];
  let root: string;
  let project: string;
  let next: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'upwind-browser-polyfills-'));
    project = path.join(root, 'app');
    next = path.join(root, 'node_modules/next');
    await mkdir(project);
    for (const file of ['package.json', moduleFile, targetFile]) {
      await mkdir(path.dirname(path.join(next, file)), { recursive: true });
      await copyFile(path.join(nextRoot, file), path.join(next, file));
    }
    await symlink(
      path.join(nextRoot, 'dist/compiled'),
      path.join(next, 'dist/compiled'),
      'junction',
    );
    vi.stubEnv('TURBOPACK', 'auto');
    vi.stubEnv('NEXT_RSPACK', undefined);
    vi.stubEnv('UPWIND_BUILD_TARGET', '');
    vi.stubEnv('BROWSERSLIST', undefined);
    vi.stubEnv('BROWSERSLIST_CONFIG', undefined);
    vi.stubEnv('BROWSERSLIST_ROOT_PATH', root);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  async function configure(
    config: Partial<Config> = {},
    target: 'cloudflare' | 'node' = 'cloudflare',
    phase: Phase = 'phase-production-build',
  ): Promise<Config> {
    const complete = { experimental: {}, turbopack: {}, ...config } as Config;
    await createAdapter({ target }).modifyConfig?.(complete, {
      phase,
      projectDir: project,
      nextVersion: '16.4.6',
    });
    return complete;
  }

  it.each(['cloudflare', 'node'] as const)(
    'installs a browser-only alias for the %s target',
    async (target) => {
      const config = await configure(
        { turbopack: { root, resolveAlias: { other: './other.js' } } },
        target,
      );

      expect(config.turbopack.root).toBe(root);
      expect(config.turbopack.resolveAlias).toStrictEqual({
        other: './other.js',
        [alias]: { browser: shim },
      });
      expect(existsSync(path.join(project, shim))).toBe(true);
    },
  );

  it('retains native URL.canParse and parses URLs with an optional base when it is missing', async () => {
    await configure();
    const { stdout } = await promisify(execFile)(process.execPath, [
      '--input-type=module',
      '--eval',
      `const file = process.argv[1];
      const native = URL.canParse;
      await import(file);
      const kept = URL.canParse === native;
      Reflect.deleteProperty(URL, 'canParse');
      await import(file + '?fallback');
      const base = new URL('https://example.com/');
      console.log(JSON.stringify([
        kept, URL.canParse(base), URL.canParse('/relative', base),
        URL.canParse('/relative'), URL.canParse('https://['), URL.canParse('/relative', 'invalid base'),
      ]));`,
      pathToFileURL(path.join(project, shim)).href,
    ]);

    expect(JSON.parse(stdout)).toStrictEqual([true, true, true, false, false, false]);
  });

  it.each([alias, '../build/polyfills/*'])(
    'retains the existing alias %s, including its conditions',
    async (key) => {
      const own = { browser: 'next/dist/build/polyfills/polyfill-module.js' };
      const config = await configure({ turbopack: { resolveAlias: { [key]: own } } });

      expect(config.turbopack.resolveAlias).toStrictEqual({ [key]: own });
      expect(existsSync(path.join(project, shim))).toBe(false);
    },
  );

  it('keeps the Next.js bootstrap when a project alias would redirect the generated module', async () => {
    const resolveAlias = { './.arkor/*': { browser: './customer-browser.mjs' } };
    const config = await configure({ turbopack: { resolveAlias } });

    expect(config.turbopack.resolveAlias).toStrictEqual(resolveAlias);
    expect(existsSync(path.join(project, shim))).toBe(false);
  });

  it('honors the production Browserslist inherited from a workspace', async () => {
    await writeFile(
      path.join(root, 'package.json'),
      JSON.stringify({
        browserslist: { production: ['ie 11'], development: ['last 1 chrome version'] },
      }),
    );
    vi.stubEnv('BROWSERSLIST_ENV', 'development');

    expect((await configure()).turbopack.resolveAlias).toBeUndefined();
    expect(existsSync(path.join(project, shim))).toBe(false);
  });

  it('uses the production default when only development has a Browserslist', async () => {
    await writeFile(path.join(root, '.browserslistrc'), '[development]\nie 11\n');
    vi.stubEnv('BROWSERSLIST_ENV', 'development');

    expect((await configure()).turbopack.resolveAlias?.[alias]).toStrictEqual({ browser: shim });
  });

  it.each(['BROWSERSLIST', 'BROWSERSLIST_CONFIG'])('honors an explicit %s', async (variable) => {
    const browserFile = path.join(root, 'custom-browsers');
    await writeFile(browserFile, 'ie 11\n');
    vi.stubEnv(variable, variable === 'BROWSERSLIST' ? 'ie 11' : browserFile);

    expect((await configure()).turbopack.resolveAlias).toBeUndefined();
    expect(existsSync(path.join(project, shim))).toBe(false);
  });

  it.each([moduleFile, 'dist/esm/build/polyfills/polyfill-module.js'])(
    'retains an unrecognized %s',
    async (file) => {
      const changed = path.join(next, file);
      await mkdir(path.dirname(changed), { recursive: true });
      await writeFile(changed, 'globalThis.futurePolyfill = true;');

      expect((await configure()).turbopack.resolveAlias).toBeUndefined();
      expect(existsSync(path.join(project, shim))).toBe(false);
    },
  );

  it('keeps the original resolution when the upstream module is unavailable', async () => {
    await rm(path.join(next, moduleFile));

    expect((await configure()).turbopack.resolveAlias).toBeUndefined();
    expect(existsSync(path.join(project, shim))).toBe(false);
  });

  it('keeps the original polyfill if Next.js changes its default browser targets', async () => {
    await writeFile(path.join(next, targetFile), "module.exports = ['safari 12'];");

    expect((await configure()).turbopack.resolveAlias).toBeUndefined();
    expect(existsSync(path.join(project, shim))).toBe(false);
  });

  it('keeps development on its configured polyfills', async () => {
    expect(
      (await configure({}, 'cloudflare', 'phase-development-server')).turbopack.resolveAlias,
    ).toBeUndefined();

    expect(existsSync(path.join(project, shim))).toBe(false);
  });

  it.each([
    [undefined, undefined],
    ['1', '1'],
  ])('leaves TURBOPACK=%s and NEXT_RSPACK=%s on the existing bootstrap', async (turbo, rspack) => {
    vi.stubEnv('TURBOPACK', turbo);
    vi.stubEnv('NEXT_RSPACK', rspack);

    expect((await configure()).turbopack.resolveAlias).toBeUndefined();
    expect(existsSync(path.join(project, shim))).toBe(false);
  });
});
