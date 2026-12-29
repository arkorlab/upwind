import { execFile as execFileCallback } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
const execFile = promisify(execFileCallback);
const directories: string[] = [];
const TYPECHECK_TIMEOUT_MS = 30_000;

/** CI builds before unit tests; stage those artifacts under the package's published export map. */
async function installedPackage(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'upwind-config-package-'));
  directories.push(root);
  const installed = path.join(root, 'node_modules/@stayingupwind/adapter');
  await mkdir(installed, { recursive: true });
  const manifest = JSON.parse(await readFile(path.join(PACKAGE, 'package.json'), 'utf8')) as {
    name: string;
    type: string;
    imports: unknown;
    publishConfig: { exports: unknown };
  };
  await writeFile(
    path.join(installed, 'package.json'),
    JSON.stringify({
      name: manifest.name,
      type: manifest.type,
      imports: manifest.imports,
      exports: manifest.publishConfig.exports,
    }),
  );
  await cp(path.join(PACKAGE, 'dist'), path.join(installed, 'dist'), { recursive: true });
  // The installed loader reads its declared dependencies; its own exports still resolve from staging.
  await symlink(
    path.join(PACKAGE, 'node_modules'),
    path.join(installed, 'node_modules'),
    'junction',
  );
  await writeFile(path.join(root, 'upwind.json'), '{"custom":{"enabled":true}}');
  return root;
}

describe('the published project configuration loader', () => {
  afterEach(async () => {
    await Promise.all(
      directories.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  it.each([
    ['NodeNext', 'NodeNext'],
    ['ESNext', 'Bundler'],
  ])('is importable and strictly typed under %s/%s', async (module, moduleResolution) => {
    const root = await installedPackage();
    await writeFile(
      path.join(root, 'smoke.mjs'),
      `import { findProjectConfigFile, readProjectConfig, readProjectConfigFile } from '@stayingupwind/adapter/project-config';
console.log(JSON.stringify({ file: await findProjectConfigFile('.'), result: await readProjectConfigFile('.'), forTheCommand: typeof readProjectConfig }));`,
    );
    const { stdout } = await execFile(process.execPath, ['smoke.mjs'], {
      cwd: root,
      timeout: TYPECHECK_TIMEOUT_MS,
    });

    expect(JSON.parse(stdout)).toStrictEqual({
      file: 'upwind.json',
      result: { file: 'upwind.json', value: { custom: { enabled: true } } },
      // Not declared: the `upwind` command of the same version reads a `deploy` section with it.
      forTheCommand: 'function',
    });

    await writeFile(
      path.join(root, 'consumer.mts'),
      `import { findProjectConfigFile, readProjectConfigFile, type ProjectConfigFile } from '@stayingupwind/adapter/project-config';
export const selected: string | undefined = await findProjectConfigFile('.');
const aliases: readonly string[] = ['custom.config.ts'];
export const result: ProjectConfigFile = await readProjectConfigFile('.', aliases);
// @ts-expect-error The caller must validate untrusted configuration values.
result.value.services;
// @ts-expect-error The project directory must be a string.
findProjectConfigFile(42);
// @ts-expect-error Host filenames must be strings.
readProjectConfigFile('.', [42]);
// @ts-expect-error The selected filename is readonly.
result.file = 'other.json';`,
    );
    await writeFile(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2023',
          module,
          moduleResolution,
          strict: true,
          noEmit: true,
          skipLibCheck: false,
          types: [],
        },
        files: ['consumer.mts'],
      }),
    );
    const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');

    await expect(
      execFile(process.execPath, [tsc, '-p', path.join(root, 'tsconfig.json')], {
        cwd: root,
        timeout: TYPECHECK_TIMEOUT_MS,
      }),
    ).resolves.toMatchObject({ stdout: '', stderr: '' });
  });
});

describe('the published main entry', () => {
  afterEach(async () => {
    await Promise.all(
      directories.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  it('loads Phinbel and executes a Turbopack replacement from the installed adapter', async () => {
    const root = await installedPackage();
    const pkg = path.join(root, 'node_modules/@node-rs/crc32');
    await mkdir(pkg, { recursive: true });
    await writeFile(
      path.join(pkg, 'package.json'),
      JSON.stringify({
        name: '@node-rs/crc32',
        version: '1.10.8',
        type: 'commonjs',
        main: 'index.js',
      }),
    );
    await writeFile(path.join(pkg, 'index.js'), 'throw new Error("loaded the native entry")');
    await writeFile(
      path.join(root, 'smoke.mjs'),
      `import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import adapter from '@stayingupwind/adapter';
const require = createRequire(import.meta.url);
const config = { experimental: {} };
await adapter.modifyConfig(config, {
  phase: 'phase-production-build', nextVersion: '16.5.3', projectDir: process.cwd(),
});
const [{ loader, options }] = config.turbopack.rules['**/node_modules/@node-rs/crc32/index.js'].loaders;
const resourcePath = require.resolve('@node-rs/crc32');
const source = await readFile(resourcePath, 'utf8');
const replacement = await require(loader).call({ resourcePath, getOptions: () => options }, source);
await writeFile(resourcePath, replacement);
console.log(require('@node-rs/crc32').crc32('123456789'));`,
    );

    const { stdout } = await execFile(process.execPath, ['smoke.mjs'], {
      cwd: root,
      env: { ...process.env, TURBOPACK: '1' },
    });

    expect(stdout.trim()).toBe('3421780262');
  });

  it.each([
    ['NodeNext', 'NodeNext'],
    ['ESNext', 'Bundler'],
  ])('carries its declarations under %s/%s', async (module, moduleResolution) => {
    const root = await installedPackage();
    await writeFile(
      path.join(root, 'consumer.mts'),
      `import adapter, {
  BUNDLE_FILE,
  createAdapter,
  OUT_DIR_NAME,
  readProjectConfig,
  type AdapterOptions,
  type RuntimeTarget,
  type UpwindConfig,
  type UpwindPlugin,
  type UpwindPluginContext,
} from '@stayingupwind/adapter';
export const config = {
  crons: [{ path: '/api/nightly', schedule: '0 3 * * *' }],
  deploy: { name: 'shop', storage: { UPWIND_D1: 'd1' } },
} satisfies UpwindConfig;
const target: RuntimeTarget = 'node';
const plugin = {
  name: 'headers',
  modifyConfig(config, context: UpwindPluginContext) {
    if (context.target === 'node') config.poweredByHeader = false;
    // @ts-expect-error Plugins cannot change the adapter's target.
    context.target = 'cloudflare';
    // @ts-expect-error Next.js has already validated this path.
    config.distDir = '.';
  },
} satisfies UpwindPlugin;
const options: AdapterOptions = { target, plugins: [plugin], sourceMaps: 'project', unshippedOutputs: 'none' };
// @ts-expect-error A plugin needs a name.
export const unnamed: UpwindPlugin = {};
export const name: string = createAdapter(options).name;
export const defaultName: string = adapter.name;
export const dir: '.arkor' = OUT_DIR_NAME;
export const file: string = BUNDLE_FILE;
export const crons: readonly { path: string }[] = (await readProjectConfig('.')).crons;
// @ts-expect-error A target is cloudflare or node.
export const wrong: RuntimeTarget = 'deno';
// @ts-expect-error A key the configuration does not name.
export const stray = { cron: [] } satisfies UpwindConfig;
// @ts-expect-error The host's options are not the configuration's.
export const mixed: AdapterOptions = { crons: [] };`,
    );
    await writeFile(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2023',
          module,
          moduleResolution,
          strict: true,
          noEmit: true,
          // `next`'s own declarations need `@types/react`, which a project that installs it has and
          // this one stages no copy of. What these declarations promise is held by the consumer
          // below, and by `published-types.ts`, which compares them with the sources.
          skipLibCheck: true,
          types: [],
        },
        files: ['consumer.mts'],
      }),
    );
    const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');

    await expect(
      execFile(process.execPath, [tsc, '-p', path.join(root, 'tsconfig.json')], {
        cwd: root,
        timeout: TYPECHECK_TIMEOUT_MS,
      }),
    ).resolves.toMatchObject({ stdout: '', stderr: '' });
  });
});
