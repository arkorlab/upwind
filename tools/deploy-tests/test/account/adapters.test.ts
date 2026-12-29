import { describe, expect, it } from 'vitest';

import { pinned } from '../../src/account/manifest.ts';
import { wranglerConfig } from '../../src/account/opennext.ts';
import { checkMetadata } from '../../src/account/upload.ts';
import {
  aheadOfNext,
  cacheFlags,
  cacheOf,
  namedOutput,
  vinextManifest,
} from '../../src/account/vinext.ts';

const NAME = 'dt-20123456789-6lrojz3cm';
const ENV = [{ name: 'FEATURE', value: 'on', secret: false }] as const;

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

describe('the cache an application is given by vinext', () => {
  const store = '@cloudflare/workers-response-store';

  it('is KV, with no package of its own, unless a run asks for another', () => {
    expect([cacheOf(''), cacheOf('kv')]).toStrictEqual(['kv', 'kv']);
    expect(cacheFlags('kv')).toStrictEqual(['--cdn-cache=data-cache', '--data-cache=kv']);
    expect(vinextManifest({}, ['app']).devDependencies).not.toHaveProperty(store);
  });

  it('is Workers Response Store as `vinext init` sets it up, which has a package beside it', () => {
    expect(cacheFlags(cacheOf('response-store'))).toContain(
      '--response-store-mode=service-binding',
    );
    expect(vinextManifest({}, ['pages'], 'response-store').devDependencies).toHaveProperty(store);
  });

  it('is Static Assets for output that does not change, with KV for data', () => {
    expect(cacheFlags(cacheOf('static-assets'))).toStrictEqual([
      '--cdn-cache=static-assets',
      '--data-cache=kv',
    ]);
    expect(vinextManifest({}, ['app'], 'static-assets').devDependencies).not.toHaveProperty(store);
  });

  it('is no other', () => {
    expect(() => cacheOf('d1')).toThrow('must be one of kv, response-store, static-assets');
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
