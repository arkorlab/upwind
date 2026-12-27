import { execFile as execFileCallback } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import {
  CONFIG_FILES,
  configFileOrder,
  findProjectConfigFile,
  readProjectConfig,
  readProjectConfigFile,
} from '../src/project-config.ts';

const directories: string[] = [];

async function cleanup(): Promise<void> {
  await Promise.all(
    directories.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
  );
}

function projectWith(file: string, value: unknown): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'upwind-project-config-'));
  directories.push(dir);
  writeFileSync(path.join(dir, file), JSON.stringify(value));
  return dir;
}

describe('the project configuration file reader', () => {
  afterEach(cleanup);

  it('preserves settings the adapter does not interpret', async () => {
    const value = { crons: 'validated by the caller', services: { api: { root: 'api' } } };
    const dir = projectWith('upwind.json', value);

    await expect(readProjectConfigFile(dir)).resolves.toStrictEqual({ file: 'upwind.json', value });
  });

  it('selects a TypeScript file without executing it', async () => {
    const dir = projectWith('upwind.json', {});
    writeFileSync(path.join(dir, 'upwind.config.ts'), "throw new Error('executed');");

    await expect(findProjectConfigFile(dir)).resolves.toBe('upwind.config.ts');
    await expect(readProjectConfigFile(dir)).rejects.toThrow('executed');
  });

  it('reads host filenames and asynchronous exports through the same loader', async () => {
    const dir = projectWith('vercel.json', { ignored: true });
    writeFileSync(
      path.join(dir, 'custom.config.ts'),
      'export default async () => ({ services: { api: { root: "api" } } });',
    );

    await expect(readProjectConfigFile(dir, ['custom.config.ts'])).resolves.toStrictEqual({
      file: 'custom.config.ts',
      value: { services: { api: { root: 'api' } } },
    });
  });

  it('returns an empty value when no configuration exists', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'upwind-empty-config-'));
    directories.push(dir);

    await expect(readProjectConfigFile(dir)).resolves.toStrictEqual({ file: undefined, value: {} });
  });
});

describe("a project's deploy settings", () => {
  afterEach(cleanup);

  it('are read from its own file, whole', async () => {
    const deploy = {
      name: 'shop',
      workersDev: false,
      hostnames: ['shop.example.com'],
      keep: 3,
      storage: { UPWIND_D1: 'd1', MEDIA: 'r2' },
      secrets: ['AUTH_SECRET'],
      images: true,
      checks: ['/', '/api/health'],
      cspNonce: { mode: 'report-only', strictDynamic: true },
      logs: true,
    };
    const config = await readProjectConfig(projectWith('upwind.json', { deploy }));

    expect(config).toStrictEqual({ file: 'upwind.json', crons: [], deploy });
  });

  it('take a check that names the statuses its path is meant to answer with', async () => {
    const deploy = {
      checks: [
        '/',
        { path: '/checkout', expect: [200] },
        { path: '/account', expect: [302, 307] },
        { path: '/api/private', expect: [401] },
      ],
    };

    await expect(readProjectConfig(projectWith('upwind.json', { deploy }))).resolves.toStrictEqual({
      file: 'upwind.json',
      crons: [],
      deploy,
    });
  });

  it('refuse a check that would pass a server error, or that expects nothing', async () => {
    for (const check of [
      { path: '/', expect: [500] },
      { path: '/', expect: [503] },
      { path: '/', expect: [] },
      { path: '/', expect: [99] },
      { path: '/', expect: [200.5] },
      { path: '//evil.example', expect: [200] },
      { path: '/\\evil.example', expect: [200] },
      { path: '/', expect: [200], follow: true },
      { expect: [200] },
    ]) {
      await expect(
        readProjectConfig(projectWith('upwind.json', { deploy: { checks: [check] } })),
      ).rejects.toThrow(/upwind\.json: deploy\.checks/u);
    }
  });

  it('take bindings to resources already on the account, by the identifiers Cloudflare takes', async () => {
    const deploy = {
      bindings: {
        HYPERDRIVE: { type: 'hyperdrive', id: '0123456789abcdef0123456789abcdef' },
        IMAGES_API: { type: 'service', service: 'image-worker', entrypoint: 'ImageApi' },
        SITE: { type: 'service', service: 'shop-edge' },
        // eslint-disable-next-line unicorn/no-keyword-prefix -- the configuration's own key.
        REPOS: { type: 'durable-object', className: 'Repository', scriptName: 'git-worker' },
        STRIPE_KEY: {
          type: 'secrets-store-secret',
          storeId: 'fedcba9876543210fedcba9876543210',
          secretName: 'stripe_key',
        },
        IMAGES: { type: 'images' },
        SESSIONS: { type: 'kv', id: '00112233445566778899aabbccddeeff' },
        UPLOADS: { type: 'r2', bucket: 'uploads' },
        MEDIA: { type: 'r2', bucket: 'media-eu', jurisdiction: 'eu' },
        ORDERS: { type: 'd1', id: '0a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d' },
      },
    };

    await expect(readProjectConfig(projectWith('upwind.json', { deploy }))).resolves.toStrictEqual({
      file: 'upwind.json',
      crons: [],
      deploy,
    });
  });

  it('refuse a binding of a kind, or with a key, Cloudflare would not take, or one passed through', async () => {
    for (const binding of [
      { type: 'hyperdrive', id: 'not-an-id' },
      { type: 'hyperdrive', id: '0123456789abcdef0123456789abcdef', localConnectionString: 'x' },
      { type: 'service', service: 'Image Worker' },
      { type: 'service', service: 'image-worker', entrypoint: 'not an export' },
      // eslint-disable-next-line unicorn/no-keyword-prefix -- the configuration's own key.
      { type: 'durable-object', className: 'Repository' },
      { type: 'secrets-store-secret', storeId: 'store', secretName: 'k' },
      { type: 'images', name: 'IMAGES' },
      { type: 'kv_namespace', id: 'x' },
      { binding: 'DB', type: 'd1' },
      // A store by its title or name, which Cloudflare binds by its id.
      { type: 'kv', id: 'sessions' },
      { type: 'd1', id: 'orders' },
      { type: 'd1', id: '0123456789abcdef0123456789abcdef' },
      // And a bucket by what no bucket is called, or in a jurisdiction that is no word.
      { type: 'r2', bucket: 'My Bucket' },
      { type: 'r2', bucket: 'ab' },
      { type: 'r2', bucket: 'uploads', jurisdiction: 'EU' },
      { type: 'r2', id: 'uploads' },
    ]) {
      await expect(
        readProjectConfig(projectWith('upwind.json', { deploy: { bindings: { X: binding } } })),
      ).rejects.toThrow(/upwind\.json: deploy\.bindings/u);
    }
    const many = Object.fromEntries(
      Array.from({ length: 65 }, (_, index) => [`B${String(index)}`, { type: 'images' }]),
    );

    await expect(
      readProjectConfig(projectWith('upwind.json', { deploy: { bindings: many } })),
    ).rejects.toThrow(/at most 64 bindings/u);
  });

  it('are not there where the project wrote none', async () => {
    await expect(readProjectConfig(projectWith('upwind.json', {}))).resolves.toStrictEqual({
      file: 'upwind.json',
      crons: [],
    });
  });

  it('are never read from vercel.json', async () => {
    await expect(
      readProjectConfig(projectWith('vercel.json', { deploy: { name: 'shop' } })),
    ).resolves.toStrictEqual({ file: 'vercel.json', crons: [] });
  });

  it('refuse a key they do not know, which would be a setting silently not applied', async () => {
    await expect(
      readProjectConfig(projectWith('upwind.json', { deploy: { keepVersions: 3 } })),
    ).rejects.toThrow(/upwind\.json: deploy/u);
  });

  it('refuse a name, a hostname or a check no deploy could use', async () => {
    for (const deploy of [
      { name: 'Shop' },
      { name: 'a--b' },
      { name: 'x'.repeat(25) },
      { hostnames: ['https://shop.example.com'] },
      { hostnames: ['localhost'] },
      { checks: ['//evil.example'] },
      { checks: ['/\\evil.example'] },
      { keep: 51 },
      { storage: { DB: 'queue' } },
    ]) {
      await expect(readProjectConfig(projectWith('upwind.json', { deploy }))).rejects.toThrow(
        /upwind\.json: deploy/u,
      );
    }
  });
});

/**
 * What a project may declare beyond `next.config`, and which file it is read from.
 *
 * Each case gets a directory of its own: a `.ts` config is imported, and Node caches a module by
 * URL, so a second test writing the same path would read the first one's module.
 */

const execFile = promisify(execFileCallback);

async function projectDir(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'adapter-config-'));
  directories.push(dir);
  for (const [name, contents] of Object.entries(files)) {
    await writeFile(path.join(dir, name), contents);
  }
  return dir;
}

const CRON = { path: '/api/cron', schedule: '0 5 * * *' };
/** What a host called the file before the adapter had a name of its own, and still answers to. */
const EARLIER = ['host.config.ts', 'host.jsonc', 'host.json'];

/**
 * A project's configuration, read by Node itself rather than by the test runner's transform, and
 * what is said on the way.
 *
 * `next build` loads this adapter in Node, and it is Node's own type stripping that has to read an
 * `upwind.config.ts` — a transform that is more forgiving than Node's would let a config through
 * here and fail the build.
 */
async function readByNode(
  dir: string,
): Promise<{ readonly config: unknown; readonly said: string }> {
  const loader = path.join(import.meta.dirname, '../src/project-config.ts');
  const { stdout, stderr } = await execFile(process.execPath, [
    '--input-type=module',
    '-e',
    `const { readProjectConfig } = await import(${JSON.stringify(pathToFileURL(loader).href)});
     process.stdout.write(JSON.stringify(await readProjectConfig(${JSON.stringify(dir)})));`,
  ]);
  return { config: JSON.parse(stdout), said: stderr };
}

describe('readProjectConfig', () => {
  afterEach(cleanup);

  it('declares nothing for a project with no configuration file', async () => {
    await expect(readProjectConfig(await projectDir({}))).resolves.toStrictEqual({
      file: undefined,
      crons: [],
    });
  });

  it('reads the crons of a vercel.json, as a project moving here already has one', async () => {
    const dir = await projectDir({
      'vercel.json': JSON.stringify({
        $schema: 'https://openapi.vercel.sh/vercel.json',
        crons: [CRON],
      }),
    });

    await expect(readProjectConfig(dir)).resolves.toStrictEqual({
      file: 'vercel.json',
      crons: [CRON],
    });
  });

  it('counts the crons of a vercel.json that a file of ours without any leaves unread', async () => {
    const vercel = JSON.stringify({ crons: [CRON, CRON] });
    const beside = async (own: unknown): Promise<number | undefined> => {
      const dir = await projectDir({ 'upwind.json': JSON.stringify(own), 'vercel.json': vercel });
      return (await readProjectConfig(dir)).cronsNotRead;
    };

    await expect(beside({ deploy: { name: 'shop' } })).resolves.toBe(2);
    await expect(beside({ crons: [] })).resolves.toBeUndefined();
    await expect(beside({ crons: [CRON] })).resolves.toBeUndefined();
  });

  it('reads an upwind.json', async () => {
    const dir = await projectDir({ 'upwind.json': JSON.stringify({ crons: [CRON] }) });

    await expect(readProjectConfig(dir)).resolves.toStrictEqual({
      file: 'upwind.json',
      crons: [CRON],
    });
  });

  it('reads up to sixteen distinct document prefixes from project config', async () => {
    const documentRewriteHints = Array.from({ length: 16 }, (_, i) => {
      return {
        fromPrefix: `/topic-${i}`,
        toPrefix: `/en/topic-${i}`,
      };
    });
    const file = 'upwind.json';
    const dir = projectWith(file, { documentRewriteHints });

    await expect(readProjectConfig(dir)).resolves.toStrictEqual({
      file,
      crons: [],
      documentRewriteHints,
    });
    await expect(
      readProjectConfig(projectWith('vercel.json', { documentRewriteHints })),
    ).resolves.not.toHaveProperty('documentRewriteHints');
  });

  it.each(
    [
      [],
      [{ fromPrefix: '/bad/', toPrefix: '/good' }],
      [
        { fromPrefix: '/a', toPrefix: '/b' },
        { fromPrefix: '/a', toPrefix: '/c' },
      ],
      Array.from({ length: 17 }, (_, i) => ({ fromPrefix: `/x${i}`, toPrefix: '/y' })),
    ].map((documentRewriteHints) => ({ documentRewriteHints })),
  )('rejects invalid prefix lists %#', async (config) => {
    await expect(readProjectConfig(projectWith('upwind.json', config))).rejects.toThrow(
      /documentRewriteHints/u,
    );
  });

  it('rejects both prefix forms together', async () => {
    const documentRewriteHint = { fromPrefix: '/a', toPrefix: '/b' };
    const dir = projectWith('upwind.json', {
      documentRewriteHint,
      documentRewriteHints: [documentRewriteHint],
    });

    await expect(readProjectConfig(dir)).rejects.toThrow(/documentRewriteHints/u);
  });

  it('reads document rewrite hints only from the project or host configuration', async () => {
    const hint = {
      rootRewriteHint: '/welcome/',
      documentRewriteHint: { fromPrefix: '/guides', toPrefix: '/en/guides' },
    };
    for (const file of ['upwind.json', 'host.json']) {
      await expect(readProjectConfig(projectWith(file, hint), EARLIER)).resolves.toStrictEqual({
        file,
        crons: [],
        ...hint,
      });
    }

    await expect(readProjectConfig(projectWith('vercel.json', hint))).resolves.toStrictEqual({
      file: 'vercel.json',
      crons: [],
    });
  });

  it.each([
    '/',
    'welcome',
    '//site.example/welcome',
    '/welcome?lang=x',
    '/welcome#section',
    '/[language]',
    '/:language',
    '/items/*',
    '/a/../b',
    '/a/%2e/b',
    '/a//b',
    '/bad%ZZ',
  ])('refuses an ambiguous root rewrite hint %s', async (rootRewriteHint) => {
    const dir = projectWith('upwind.json', { rootRewriteHint });

    await expect(readProjectConfig(dir)).rejects.toThrow(/upwind\.json: rootRewriteHint/u);
  });

  it.each([
    { fromPrefix: '/', toPrefix: '/guides' },
    { fromPrefix: '/guides/', toPrefix: '/en/guides' },
    { fromPrefix: '/guides', toPrefix: '/guides' },
    { fromPrefix: '/guides', toPrefix: '/en/[page]' },
    { fromPrefix: '/guides', toPrefix: '/en/%2e%2e/guides' },
    { fromPrefix: '/en%2Fguides', toPrefix: '/guides' },
    { fromPrefix: '/en%252Fguides', toPrefix: '/guides' },
    { fromPrefix: '/guides', toPrefix: '/en/guides?draft' },
  ])('refuses an ambiguous document rewrite hint %j', async (documentRewriteHint) => {
    const dir = projectWith('upwind.json', { documentRewriteHint });

    await expect(readProjectConfig(dir)).rejects.toThrow(/upwind\.json: documentRewriteHint/u);
  });

  it('reads an upwind.jsonc with the comments and trailing commas the name promises', async () => {
    const dir = await projectDir({
      'upwind.jsonc': `{
  // The nightly sweep.
  "crons": [
    /* one job */
    { "path": "/api/cron", "schedule": "0 5 * * *" },
  ],
}`,
    });

    await expect(readProjectConfig(dir)).resolves.toStrictEqual({
      file: 'upwind.jsonc',
      crons: [CRON],
    });
  });

  it('refuses a comment in an upwind.json, where the name does not promise one', async () => {
    const dir = await projectDir({ 'upwind.json': '{ // no\n"crons": [] }' });

    await expect(readProjectConfig(dir)).rejects.toThrow(/upwind\.json/u);
  });

  it('reads an upwind.config.ts through Node, types and all', async () => {
    const dir = await projectDir({
      'upwind.config.ts': `const schedule: string = '0 5 * * *';
export default { crons: [{ path: '/api/cron', schedule }] } satisfies {
  crons: { path: string; schedule: string }[];
};
`,
    });

    await expect(readProjectConfig(dir)).resolves.toStrictEqual({
      file: 'upwind.config.ts',
      crons: [CRON],
    });
  });

  it('calls an upwind.config.ts that exports a function, so a declaration can be computed', async () => {
    const dir = await projectDir({
      'upwind.config.ts': `export default async () => ({
  crons: [1, 2].map((n) => ({ path: \`/api/cron/\${n}\`, schedule: '0 5 * * *' })),
});
`,
    });

    await expect(readProjectConfig(dir)).resolves.toStrictEqual({
      file: 'upwind.config.ts',
      crons: [
        { path: '/api/cron/1', schedule: '0 5 * * *' },
        { path: '/api/cron/2', schedule: '0 5 * * *' },
      ],
    });
  });

  it('is read by Node itself, whose type stripping is what a build has', async () => {
    const dir = await projectDir({
      'upwind.config.ts': `interface Job { path: string; schedule: string }
const crons: Job[] = [{ path: '/api/cron', schedule: '0 5 * * *' }];
export default { crons };
`,
    });

    await expect(readByNode(dir)).resolves.toStrictEqual({
      config: { file: 'upwind.config.ts', crons: [CRON] },
      said: '',
    });
  });

  it.each([
    ['names no type', '{"name":"shop"}'],
    ['says it is CommonJS', '{"name":"shop","type":"commonjs"}'],
    ['says it is ES modules', '{"name":"shop","type":"module"}'],
  ])(
    'is an ES module by its default export where the package %s, and nothing is said of it',
    async (_, manifest) => {
      const dir = await projectDir({
        'package.json': manifest,
        'upwind.config.ts': `const path: string = '/api/cron';
export default { crons: [{ path, schedule: '0 5 * * *' }] };
`,
      });

      await expect(readByNode(dir)).resolves.toStrictEqual({
        config: { file: 'upwind.config.ts', crons: [CRON] },
        said: '',
      });
    },
  );

  it('is an ES module for a project that is reached through a link', async () => {
    const dir = await projectDir({
      'package.json': '{"name":"shop","type":"commonjs"}',
      'upwind.config.ts': `const path: string = '/api/cron';
export default { crons: [{ path, schedule: '0 5 * * *' }] };
`,
    });
    const link = path.join(await projectDir({}), 'app');
    await symlink(dir, link, 'dir');

    await expect(readByNode(link)).resolves.toStrictEqual({
      config: { file: 'upwind.config.ts', crons: [CRON] },
      said: '',
    });
  });

  it.each([
    [
      'has a comment above it',
      `/**
 * What \`upwind deploy\` reads. Not \`module.exports\`:
 */
export default { crons: [{ path: '/api/cron' as string, schedule: '0 5 * * *' }] };
`,
    ],
    [
      'is an export list’s',
      `const config = { crons: [{ path: '/api/cron' as string, schedule: '0 5 * * *' }] };
export { config as default };
`,
    ],
  ])('is an ES module where its default export %s', async (_, source) => {
    for (const manifest of ['{"name":"shop"}', '{"name":"shop","type":"commonjs"}']) {
      const dir = await projectDir({ 'package.json': manifest, 'upwind.config.ts': source });

      await expect(readByNode(dir)).resolves.toStrictEqual({
        config: { file: 'upwind.config.ts', crons: [CRON] },
        said: '',
      });
    }
  });

  it.each([
    [
      'it is written as CommonJS',
      `const path: string = '/api/cron';
module.exports = { crons: [{ path, schedule: '0 5 * * *' }] };
`,
    ],
    [
      'only a comment of it has a default export',
      `/*
export default { crons: [] };
*/
module.exports = { crons: [{ path: '/api/cron' as string, schedule: '0 5 * * *' }] };
`,
    ],
    [
      'only a text of it has a default export',
      `const example: string = \`
export default { crons: [] };
\`;
module.exports = { crons: example === '' ? [] : [{ path: '/api/cron', schedule: '0 5 * * *' }] };
`,
    ],
  ])('is read as CommonJS where %s', async (_, source) => {
    const dir = await projectDir({
      'package.json': '{"name":"shop"}',
      'upwind.config.ts': source,
    });

    await expect(readByNode(dir)).resolves.toStrictEqual({
      config: { file: 'upwind.config.ts', crons: [CRON] },
      said: '',
    });
  });

  it('fails the build with the file’s name when the config’s own code throws', async () => {
    const dir = await projectDir({
      'upwind.config.ts': "export default () => { throw new Error('no schedule for you'); };\n",
    });

    await expect(readProjectConfig(dir)).rejects.toThrow(
      /upwind\.config\.ts: no schedule for you/u,
    );
  });

  it('refuses an upwind.config.ts with no default export', async () => {
    const dir = await projectDir({ 'upwind.config.ts': 'export const crons = [];\n' });

    await expect(readProjectConfig(dir)).rejects.toThrow(/expected a default export/u);
  });

  /**
   * The files are not merged: the first one that exists is the whole of the configuration. A
   * project that has moved keeps its `vercel.json` for Vercel, and what it tells this adapter is
   * in the file named after it.
   */
  it('reads the first file of the order and no other', async () => {
    const dir = await projectDir({
      'upwind.jsonc': JSON.stringify({ crons: [CRON] }),
      'upwind.json': JSON.stringify({ crons: [{ path: '/api/json', schedule: '0 5 * * *' }] }),
      'vercel.json': JSON.stringify({ crons: [{ path: '/api/vercel', schedule: '0 5 * * *' }] }),
    });

    await expect(readProjectConfig(dir)).resolves.toStrictEqual({
      file: 'upwind.jsonc',
      crons: [CRON],
    });
  });

  it('looks for the files in the documented order', () => {
    expect([...CONFIG_FILES]).toStrictEqual([
      'upwind.config.ts',
      'upwind.jsonc',
      'upwind.json',
      'vercel.json',
    ]);
  });

  /**
   * A host that read the same file under an earlier name keeps reading it, after this adapter's own
   * names and before `vercel.json`. A build that simply stopped looking would read an empty
   * configuration from a project that wrote one — not no configuration — and the crons it declares
   * would be taken as withdrawn.
   */
  it("reads a host's earlier names after its own and before Vercel's", () => {
    expect([...configFileOrder(EARLIER)]).toStrictEqual([
      'upwind.config.ts',
      'upwind.jsonc',
      'upwind.json',
      ...EARLIER,
      'vercel.json',
    ]);
    expect([...configFileOrder()]).toStrictEqual([...CONFIG_FILES]);
  });

  it("reads the crons out of a host's earlier file", async () => {
    const dir = await projectDir({ 'host.jsonc': JSON.stringify({ crons: [CRON] }) });

    await expect(readProjectConfig(dir, EARLIER)).resolves.toStrictEqual({
      file: 'host.jsonc',
      crons: [CRON],
    });
  });

  it("prefers this adapter's own name to a host's earlier one", async () => {
    const dir = await projectDir({
      'upwind.json': JSON.stringify({ crons: [CRON] }),
      'host.json': JSON.stringify({ crons: [{ path: '/api/old', schedule: '0 6 * * *' }] }),
    });

    await expect(readProjectConfig(dir, EARLIER)).resolves.toStrictEqual({
      file: 'upwind.json',
      crons: [CRON],
    });
  });

  it("prefers a host's earlier name to a vercel.json", async () => {
    const dir = await projectDir({
      'host.jsonc': JSON.stringify({ crons: [CRON] }),
      'vercel.json': JSON.stringify({ crons: [{ path: '/api/vercel', schedule: '0 7 * * *' }] }),
    });

    await expect(readProjectConfig(dir, EARLIER)).resolves.toStrictEqual({
      file: 'host.jsonc',
      crons: [CRON],
    });
  });

  it('reads nothing of an earlier name a host does not answer to', async () => {
    const dir = await projectDir({ 'host.jsonc': JSON.stringify({ crons: [CRON] }) });

    await expect(readProjectConfig(dir)).resolves.toStrictEqual({ file: undefined, crons: [] });
  });

  it('ignores the keys of a vercel.json that are not this adapter’s to honour', async () => {
    const dir = await projectDir({
      'vercel.json': JSON.stringify({
        crons: [CRON],
        // `next.config` is where this adapter reads routing from; these are not read at all.
        rewrites: [{ source: '/a', destination: '/b' }],
        regions: ['iad1'],
      }),
    });

    await expect(readProjectConfig(dir)).resolves.toStrictEqual({
      file: 'vercel.json',
      crons: [CRON],
    });
  });

  it.each([
    ['a schedule with a day name', { crons: [{ path: '/api/cron', schedule: '0 0 * * MON' }] }],
    ['a schedule with six fields', { crons: [{ path: '/api/cron', schedule: '0 0 0 * * *' }] }],
    ['a path that is a URL', { crons: [{ path: 'https://x.test/a', schedule: '0 5 * * *' }] }],
    ['crons that are not a list', { crons: { path: '/a', schedule: '0 5 * * *' } }],
  ])('fails the build on %s', async (_case, config) => {
    const dir = await projectDir({ 'upwind.json': JSON.stringify(config) });

    await expect(readProjectConfig(dir)).rejects.toThrow(/@stayingupwind\/adapter: upwind\.json/u);
  });

  it('fails the build on a file that will not parse', async () => {
    const dir = await projectDir({ 'vercel.json': '{ "crons": [' });

    await expect(readProjectConfig(dir)).rejects.toThrow(/vercel\.json/u);
  });

  it.each([
    ['off', false],
    ['on', true],
    ['on budgets of its own', { maxMiB: 30, maxCodeMiB: 8 }],
  ])("reads a project's split %s from an upwind.json", async (_case, split) => {
    const dir = await projectDir({ 'upwind.json': JSON.stringify({ functions: { split } }) });

    await expect(readProjectConfig(dir)).resolves.toStrictEqual({
      file: 'upwind.json',
      crons: [],
      split,
    });
  });

  it('refuses a split budget it would otherwise silently not apply', async () => {
    const dir = await projectDir({
      'upwind.json': JSON.stringify({ functions: { split: { maxCodeMB: 8 } } }),
    });

    await expect(readProjectConfig(dir)).rejects.toThrow(/@stayingupwind\/adapter: upwind\.json/u);
  });

  it("reads nothing of a vercel.json's functions, which are Vercel's own settings", async () => {
    const dir = await projectDir({
      'vercel.json': JSON.stringify({
        crons: [CRON],
        functions: { 'api/*.ts': { memory: 1024, maxDuration: 10 } },
      }),
    });

    await expect(readProjectConfig(dir)).resolves.toStrictEqual({
      file: 'vercel.json',
      crons: [CRON],
    });
  });
});
