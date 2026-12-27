import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { pinned } from '../../src/account/manifest.ts';
import {
  finishOpenNextBuild,
  prepareOpenNextBuild,
  wranglerConfig,
  writeConfig,
} from '../../src/account/opennext.ts';
import { checkMetadata } from '../../src/account/upload.ts';
import { aheadOfNext, namedOutput, vinextManifest } from '../../src/account/vinext.ts';

const NAME = 'dt-20123456789-6lrojz3cm';
const ENV = [{ name: 'FEATURE', value: 'on', secret: false }] as const;

describe('preparing an OpenNext application', () => {
  it.each([
    ['project', 'project'],
    ['projects/site', 'projects/site'],
    ['projects/site', 'dist/projects/site'],
    ['projects/site', 'projects'],
  ])('builds %s in the declared output %s and previews the same Worker', (source, output) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'opennext-'));
    try {
      mkdirSync(path.join(dir, source), { recursive: true });
      writeFileSync(path.join(dir, source, 'next.config.mjs'), 'export default {}');
      writeFileSync(path.join(dir, 'next.config.js'), 'module.exports = {}');
      writeFileSync(
        path.join(dir, 'vercel.json'),
        JSON.stringify({ outputDirectory: `${output}/.next` }),
      );
      const command = prepareOpenNextBuild(dir, true);

      expect(command.includes('--skipNextBuild')).toBe(output === 'dist/projects/site');

      const paths = { appPath: source, buildOutputPath: output, packageJsonPath: 'package.json' };

      expect(readFileSync(path.join(dir, 'open-next.config.mjs'), 'utf8')).toContain(
        JSON.stringify(paths),
      );
      expect(existsSync(path.join(dir, 'open-next.config.ts'))).toBe(false);
      expect(existsSync(path.join(dir, source, 'public', '_headers'))).toBe(true);

      const config = (): unknown =>
        JSON.parse(readFileSync(path.join(dir, 'wrangler.jsonc'), 'utf8'));
      const worker = {
        main: `${output}/.open-next/worker.js`,
        assets: { directory: `${output}/.open-next/assets`, run_worker_first: true },
      };

      expect(config()).toMatchObject(worker);

      mkdirSync(path.join(dir, output, '.next'), { recursive: true });
      writeFileSync(path.join(dir, output, '.next', 'BUILD_ID'), 'built\n');

      expect(finishOpenNextBuild(dir, true)).toStrictEqual({ buildId: 'built' });
      expect(readFileSync(path.join(dir, 'open-next.config.ts'), 'utf8')).toContain(
        './open-next.config.mjs',
      );

      writeConfig(dir, 'dt', ENV, true);

      expect(config()).toMatchObject({ ...worker, vars: { FEATURE: 'on' } });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses ambiguous and escaping nested paths and leaves account builds alone', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'opennext-'));
    try {
      for (const source of ['apps/a', 'apps/b']) {
        mkdirSync(path.join(dir, source), { recursive: true });
        writeFileSync(path.join(dir, source, 'next.config.js'), 'module.exports = {}');
      }
      symlinkSync(path.join(dir, 'apps'), path.join(dir, 'alias'), 'junction');
      for (const output of ['apps', '/other', '../out', 'apps/../../out', 'alias/b']) {
        writeFileSync(
          path.join(dir, 'vercel.json'),
          JSON.stringify({ outputDirectory: `${output}/.next` }),
        );

        expect(() => prepareOpenNextBuild(dir, true)).toThrow('outputDirectory');
      }
      writeFileSync(
        path.join(dir, 'vercel.json'),
        JSON.stringify({ outputDirectory: 'apps/a/.next' }),
      );

      expect(prepareOpenNextBuild(dir, false)).toStrictEqual([
        'exec',
        'opennextjs-cloudflare',
        'build',
      ]);

      const worker = readFileSync(path.join(dir, 'wrangler.jsonc'), 'utf8');

      expect(JSON.parse(worker)).toStrictEqual(wranglerConfig('dt', []));
      expect(existsSync(path.join(dir, 'apps/a/public/_headers'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('preserves strict type checking and serves assets behind middleware in local preview', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'opennext-'));
    try {
      const tsconfig = path.join(dir, 'tsconfig.json');
      const strict = JSON.stringify({
        compilerOptions: { skipLibCheck: false },
        include: ['**/*.ts'],
      });
      writeFileSync(tsconfig, strict);

      expect(prepareOpenNextBuild(dir, true)).toStrictEqual([
        'exec',
        'opennextjs-cloudflare',
        'build',
        '--openNextConfigPath',
        'open-next.config.mjs',
      ]);
      expect(existsSync(path.join(dir, 'open-next.config.mjs'))).toBe(true);
      expect(existsSync(path.join(dir, 'open-next.config.ts'))).toBe(false);
      expect(readFileSync(tsconfig, 'utf8')).toBe(strict);

      const config = (): unknown =>
        JSON.parse(readFileSync(path.join(dir, 'wrangler.jsonc'), 'utf8'));
      const assets = {
        binding: 'ASSETS',
        directory: '.open-next/assets',
        run_worker_first: true,
        html_handling: 'none',
        not_found_handling: 'none',
      };

      expect(config()).toMatchObject({ assets });

      writeConfig(dir, 'dt', ENV, true);

      expect(config()).toMatchObject({ assets, vars: { FEATURE: 'on' } });
      expect(wranglerConfig(NAME, ENV)).not.toHaveProperty('assets.run_worker_first');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("a test application's packages for vinext", () => {
  const react = pinned('vinext')['react'];

  it('has one React for every part of the App Router', () => {
    const manifest = { dependencies: { next: '16.5.3', react: '19.0.0' } };
    const { dependencies, devDependencies } = vinextManifest(manifest, ['app', 'package.json']);

    expect(dependencies).toStrictEqual({ next: '16.5.3', react });
    expect(devDependencies).toMatchObject({
      'react-dom': react,
      'react-server-dom-webpack': react,
      vinext: pinned('vinext')['vinext'],
    });
  });

  it('leaves the React of the Pages Router as the application has it', () => {
    const manifest = { dependencies: { react: '18.3.1', 'react-dom': '18.3.1' } };
    const { dependencies, devDependencies } = vinextManifest(manifest, ['pages']);

    expect(dependencies).toStrictEqual(manifest.dependencies);
    expect(devDependencies).not.toHaveProperty('react-server-dom-webpack');
  });

  it.each([
    ['1.32.0', '^1.70.0'],
    ['^0.29.0', '^1.70.0'],
    ['1.77.8', '1.77.8'],
    ['latest', 'latest'],
  ])('has a Sass that Vite takes: %s is %s', (asked, given) => {
    const manifest = { devDependencies: { sass: asked } };

    expect(vinextManifest(manifest, []).devDependencies?.['sass']).toBe(given);
  });

  it('can load a configuration in TypeScript, and is held to no other package manager', () => {
    const changed = vinextManifest({ packageManager: 'npm@10.0.0' }, ['next.config.ts']);

    expect(changed.devDependencies).toHaveProperty('jiti');
    expect(changed).not.toHaveProperty('packageManager');

    const plain = vinextManifest({ packageManager: 'pnpm@12.9.1' }, ['next.config.js']);

    expect(plain.devDependencies).not.toHaveProperty('jiti');
    expect(plain.packageManager).toBe('pnpm@12.9.1');
  });

  it("does not change the manifest it is given, which is the application's", () => {
    const manifest = { dependencies: { react: '19.0.0' } };
    vinextManifest(manifest, ['app']);

    expect(manifest).toStrictEqual({ dependencies: { react: '19.0.0' } });
  });
});

describe("what an application's build does ahead of Next.js's", () => {
  it.each([
    ['next build && pnpm post-build', undefined],
    ['pnpm run setup && next build && pnpm post-build', 'pnpm run setup'],
    ['a && b && pnpm next build --webpack', 'a && b'],
    ['pnpm i && pnpm run --dir apps/web build', undefined],
    [undefined, undefined],
  ])('is done before Vite builds: of %s, %s', (build, ahead) => {
    expect(aheadOfNext(build)).toBe(ahead);
  });
});

describe('the Worker an adapter is told to deploy', () => {
  it('is named and on its route alone, with the variables of the application', () => {
    const built = { name: 'app', workersDev: true, env: { ASSETS: { type: 'assets' } } };

    expect(namedOutput(built, NAME, ENV)).toMatchObject({
      name: NAME,
      workersDev: false,
      previewUrls: false,
      env: { ASSETS: { type: 'assets' }, FEATURE: { type: 'text', value: 'on' } },
    });
  });

  it("keeps a binding of vinext's own over a variable of its name", () => {
    const built = { env: { ASSETS: { type: 'assets' } } };
    const { env } = namedOutput(built, NAME, [{ name: 'ASSETS', value: 'x', secret: false }]);

    expect(env).toMatchObject({ ASSETS: { type: 'assets' } });
  });

  it('is refused where the build wrote another shape', () => {
    expect(() => namedOutput({ bindings: [] }, NAME, ENV)).toThrow('another shape');
  });

  it("binds OpenNext's Worker to stores the relay lets it have", () => {
    const config = wranglerConfig(NAME, ENV);

    expect(config).toMatchObject({ name: NAME, workers_dev: false, vars: { FEATURE: 'on' } });

    const [bucket] = config['r2_buckets'] as { readonly bucket_name: string }[];
    const [service] = config['services'] as { readonly service: string }[];
    const metadata = {
      main_module: 'worker.js',
      bindings: [
        { type: 'r2_bucket', name: 'R2', bucket_name: bucket?.bucket_name },
        { type: 'service', name: 'SELF', service: service?.service },
      ],
    };
    const own = {
      script: (name: string) => name === NAME,
      kv: () => false,
      bucket: (name: string) => name === `${NAME}-cache`,
    };

    expect(checkMetadata(metadata, { own, preview: false })).toStrictEqual(metadata);
  });
});
