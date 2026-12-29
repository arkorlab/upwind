import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EXISTING_BINDING_KINDS } from '../../src/deploy/existing-bindings.ts';
import { ownVersion } from '../../src/manifest.ts';
import { parseMigrateRequest } from '../../src/migrate/args.ts';
import { runMigrate } from '../../src/migrate/command.ts';
import { readProject } from '../../src/migrate/project.ts';
import { buildDirectory, rewriteScript } from '../../src/migrate/scripts.ts';
import { fromHere } from '../../src/migrate/shell.ts';
import { namesSecret } from '../../src/migrate/upwind-config.ts';
import { buildsWithWebpack } from '../../src/migrate/webpack.ts';
import { readWrangler } from '../../src/migrate/wrangler.ts';
import {
  COMPLEX,
  type Fixture,
  MONOREPO,
  OPEN_NEXT,
  PLAIN,
  UNSUPPORTED,
  VERCEL,
  written,
} from './fixtures.ts';

/**
 * `upwind migrate`: what it says of an app before it changes anything, what it would change and
 * what it leaves alone, and that it writes only when told to — once, and never over a change made
 * meanwhile.
 */

const CLI = path.join(import.meta.dirname, '../../src/cli.ts');

function read(dir: string, file: string): string {
  return readFileSync(path.join(dir, file), 'utf8');
}

/** Every file of the fixture as the directory holds it now. */
function snapshot(dir: string, fixture: Fixture): Record<string, string> {
  return Object.fromEntries(Object.keys(fixture).map((file) => [file, read(dir, file)]));
}

/** OPEN_NEXT, with these scripts in place of its own. */
function openNextWith(scripts: Readonly<Record<string, string>>): Fixture {
  const manifest = JSON.parse(read(written(OPEN_NEXT), 'package.json')) as Record<string, unknown>;
  return { ...OPEN_NEXT, 'package.json': `${JSON.stringify({ ...manifest, scripts })}\n` };
}

const options = (dir: string, more: { dryRun?: boolean; apply?: boolean; json?: boolean } = {}) => {
  return {
    projectDir: dir,
    dryRun: more.dryRun ?? false,
    apply: more.apply ?? false,
    json: more.json ?? false,
  };
};

describe('`upwind migrate`', () => {
  let said: string[];
  const keep = (text: string): void => {
    said.push(text);
  };

  beforeEach(() => {
    said = [];
    vi.spyOn(console, 'log').mockImplementation(keep);
    vi.spyOn(console, 'error').mockImplementation(keep);
    vi.spyOn(console, 'warn').mockImplementation(keep);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads an app and says what it would change, writing nothing on a dry run', async () => {
    const dir = written(PLAIN);

    await expect(runMigrate(options(dir, { dryRun: true }))).resolves.toBe(0);

    const out = said.join('\n');

    expect(snapshot(dir, PLAIN)).toStrictEqual(PLAIN);
    expect(said[1]).toContain('This is a dry run.');
    expect(said[2]).toContain("We won't install packages, run your code or deploy anything.");
    expect(
      [
        'package manager: pnpm (packageManager)',
        'Next.js 16.5.3',
        'scripts.dev: next dev --port 4000 → upwind dev --port 4000',
        `+     "upwind": "${String(await ownVersion())}",`,
        '-     "dev": "next dev --port 4000",',
        '+     "dev": "upwind dev --port 4000",',
        'No files changed.',
        `migrate ${fromHere(dir)} --apply`,
        'test on Workers locally',
        "If you're signed in, it uses your Cloudflare credentials",
      ].filter((line) => !out.includes(line)),
    ).toStrictEqual([]);
  });

  it('writes only the files it named, keeping the rest of each as it was, with --apply', async () => {
    const dir = written(PLAIN);
    const version = String(await ownVersion());

    await expect(runMigrate(options(dir, { apply: true }))).resolves.toBe(0);
    expect(said[1]).toContain("With --apply, we'll write");
    expect(said.join('\n')).toContain(
      'upwind: wrote package.json, next.config.ts, .gitignore\n\nRun these to install',
    );

    const manifest = JSON.parse(read(dir, 'package.json')) as Record<
      string,
      Record<string, string>
    >;

    expect({
      scripts: manifest['scripts'],
      dev: manifest['devDependencies'],
      files: manifest['files'],
    }).toStrictEqual({
      scripts: {
        dev: 'upwind dev --port 4000',
        build: 'upwind build',
        start: 'next start',
        lint: 'eslint',
      },
      dev: { typescript: '^6.0.3', upwind: version, '@stayingupwind/adapter': version },
      files: ['app'],
    });
    expect(read(dir, 'next.config.ts')).toBe(
      `import { createRequire } from 'node:module';\n${String(PLAIN['next.config.ts']).replace(
        'const nextConfig: NextConfig = {\n',
        "const nextConfig: NextConfig = {\n  ...(process.env.VERCEL ? {} : { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') }),\n",
      )}`,
    );
    expect(read(dir, '.gitignore')).toContain('/.arkor/');
    expect(read(dir, 'app/page.tsx')).toBe(PLAIN['app/page.tsx']);
  });

  it('changes nothing more when run again on what it wrote', async () => {
    const dir = written(PLAIN);

    await expect(runMigrate(options(dir, { apply: true }))).resolves.toBe(0);

    const after = snapshot(dir, PLAIN);
    said = [];

    await expect(runMigrate(options(dir, { apply: true }))).resolves.toBe(0);
    expect(snapshot(dir, PLAIN)).toStrictEqual(after);
    expect(said).toContain('No automatic edits needed.');
    expect(said).toContain('Run these to install, build and test on Workers locally.');
  });

  it('asks before writing at a terminal, and writes nothing for anything but yes', async () => {
    for (const reply of ['', 'n', 'N', 'whatever', 'yes please']) {
      const dir = written(PLAIN);

      await expect(runMigrate(options(dir), { ask: () => Promise.resolve(reply) })).resolves.toBe(
        0,
      );
      expect(snapshot(dir, PLAIN)).toStrictEqual(PLAIN);
    }
    const dir = written(PLAIN);

    said = [];

    await expect(runMigrate(options(dir), { ask: () => Promise.resolve('y') })).resolves.toBe(0);

    expect(said[1]).toContain('ask before editing any files');
    expect(read(dir, 'package.json')).toContain('"upwind dev --port 4000"');
  });

  it('writes nothing where a file changed between the question and the answer', async () => {
    const dir = written(PLAIN);
    const ask = (): Promise<string> => {
      writeFileSync(path.join(dir, 'next.config.ts'), '// edited meanwhile\nexport default {};\n');
      return Promise.resolve('y');
    };

    await expect(runMigrate(options(dir), { ask })).resolves.toBe(1);
    expect(read(dir, 'package.json')).toBe(PLAIN['package.json']);
    expect(read(dir, 'next.config.ts')).toBe('// edited meanwhile\nexport default {};\n');
    expect(said.join('\n')).toContain(
      'next.config.ts changed since it was read, so nothing was written',
    );
  });

  it('writes nothing where a file it would replace cannot be read, and finishes on a run again', async () => {
    const dir = written(PLAIN);
    const before = read(dir, 'package.json');
    // A directory where `.gitignore` should be: what is there was never read, so nothing replaces it.
    const blocked = path.join(dir, '.gitignore');
    rmSync(blocked);
    mkdirSync(path.join(blocked, 'in-the-way'), { recursive: true });

    await expect(runMigrate(options(dir, { apply: true }))).resolves.toBe(1);
    expect(said.join('\n')).toContain('upwind: .gitignore could not be read (');
    expect(said.join('\n')).toContain('so nothing was written');
    expect(read(dir, 'package.json')).toBe(before);

    rmSync(blocked, { recursive: true });
    said = [];

    await expect(runMigrate(options(dir, { apply: true }))).resolves.toBe(0);
    expect(said.join('\n')).toContain('upwind: wrote package.json, next.config.ts, .gitignore');
    expect(read(dir, '.gitignore')).toContain('/.arkor/');
  });

  it('reads no file through a link: nothing it points at is said, and nothing is written over it', async () => {
    const dir = written(PLAIN);
    // What a link in a checkout could point at: a file of the machine's, such as the environment
    // of the process reading it.
    const elsewhere = mkdtempSync(path.join(tmpdir(), 'upwind-migrate-outside-'));
    const outside = path.join(elsewhere, 'env');
    writeFileSync(outside, 'CLOUDFLARE_API_TOKEN=UPWIND_TEST_SECRET_7d1c\n');
    symlinkSync(outside, path.join(dir, '.nvmrc'));
    symlinkSync(outside, path.join(dir, '.node-version'));

    await expect(runMigrate(options(dir, { dryRun: true, json: true }))).resolves.toBe(0);
    expect(said.join('\n')).not.toContain('UPWIND_TEST_SECRET_7d1c');

    // A Wrangler configuration that is a link is not read either, and nothing is planned without it.
    symlinkSync(outside, path.join(dir, 'wrangler.jsonc'));
    said = [];

    await expect(runMigrate(options(dir, { apply: true }))).resolves.toBe(1);
    expect(said.join('\n')).toContain(
      'upwind: wrangler.jsonc: it is a link, which migrate does not follow; nothing was changed',
    );
    expect(said.join('\n')).not.toContain('UPWIND_TEST_SECRET_7d1c');
    expect(snapshot(dir, PLAIN)).toStrictEqual(PLAIN);
    expect(readFileSync(outside, 'utf8')).toBe('CLOUDFLARE_API_TOKEN=UPWIND_TEST_SECRET_7d1c\n');
  });

  it('prints what it read of the project with its control characters escaped', async () => {
    // A binding name that would set the terminal's clipboard (OSC 52) if printed as it is.
    const dir = written({
      ...OPEN_NEXT,
      'wrangler.jsonc':
        '{\n  "name": "forge",\n  "kv_namespaces": [{ "binding": "CACHE\\u001b]52;c;aGk=\\u0007", "id": "x" }],\n}\n',
    });

    await expect(runMigrate(options(dir, { dryRun: true }))).resolves.toBe(0);
    expect(said.join('\n')).toContain(String.raw`CACHE\u001b]52;c;aGk=\u0007`);
    expect(said.join('\n')).not.toContain('\u{1B}');
    expect(said.join('\n')).not.toContain('\u{7}');
  });

  it('reads the Node.js a .nvmrc pins from its first line, as nvm does', async () => {
    const dir = written({ ...PLAIN, '.nvmrc': '24\nnot a version\n' });

    await expect(runMigrate(options(dir, { dryRun: true }))).resolves.toBe(0);
    expect(said.join('\n')).toContain('engines.node >=24, .nvmrc 24');
    expect(said.join('\n')).not.toContain('not a version');
  });

  it('keeps Vercel building: vercel.json and next.config untouched, the build script upwind’s', async () => {
    const dir = written(VERCEL);

    await expect(runMigrate(options(dir, { apply: true }))).resolves.toBe(0);

    const out = said.join('\n');

    expect(read(dir, 'vercel.json')).toBe(VERCEL['vercel.json']);
    expect(read(dir, 'next.config.ts')).toBe(VERCEL['next.config.ts']);
    expect(read(dir, 'package.json')).toContain('"build": "upwind build"');
    expect(out).toContain('vercel.json, with 2 cron jobs, kept as it is');
    expect(out).toContain('package manager: npm (package-lock.json)');
    expect(out).toContain('npx upwind preview --check');
  });

  it('leaves the secret of the cron routes to the person, unless the project names it already', async () => {
    const guarded: Fixture = {
      ...VERCEL,
      'app/api/nightly/route.ts': 'if (secret !== process.env.CRON_SECRET) return refused;',
    };
    const step = "give the cron jobs' CRON_SECRET, which app/api/nightly/route.ts reads";

    await runMigrate(options(written(guarded), { dryRun: true }));

    expect(said.join('\n')).toContain(step);
    expect(said.join('\n')).toContain('copy `crons` into it');

    said.length = 0;
    await runMigrate(options(written(VERCEL), { dryRun: true }));

    expect(said.join('\n')).not.toContain('CRON_SECRET');
  });

  it.each([
    ['upwind.jsonc', '{ "deploy": { "secrets": ["CRON_SECRET"], }, } // ours', true],
    [
      'upwind.config.ts',
      "export default defineConfig({ deploy: { secrets: ['CRON_SECRET'] } });",
      true,
    ],
    [
      'upwind.config.ts',
      '// TODO: add CRON_SECRET\nexport default { deploy: { secrets: [] } };',
      false,
    ],
    ['upwind.config.ts', "export default { crons: 'CRON_SECRET' };", false],
    ['upwind.json', '{ "deploy": CRON_SECRET', false],
  ])('takes %s to give the cron secret only where it lists it: %s', (file, text, named) => {
    expect(namesSecret(file, text, 'CRON_SECRET')).toBe(named);
  });

  it('leaves the text of upwind’s configuration out of the facts a report has', async () => {
    const dir = written({ ...VERCEL, 'upwind.json': '{ "name": "private-name" }' });
    const { upwindConfig } = await readProject(dir);

    expect(upwindConfig).toStrictEqual({ file: 'upwind.json', namesCronSecret: false });
  });

  it('sorts an OpenNext app’s Wrangler configuration by what upwind deploy can bind, and shows no value', async () => {
    const dir = written(OPEN_NEXT);

    await expect(runMigrate(options(dir, { dryRun: true }))).resolves.toBe(0);

    const out = said.join('\n');
    const report = await readWrangler(dir);
    const byReadiness = (readiness: string): string[] => {
      if (report === undefined || 'why' in report) {
        return [];
      }
      return report.report.items
        .filter((item) => item.readiness === readiness)
        .map((item) => `${item.at} ${item.name ?? ''}`.trim());
    };

    expect({
      ready: byReadiness('ready'),
      manual: byReadiness('manual'),
      unsupported: byReadiness('unsupported'),
      notNeeded: byReadiness('not-needed'),
    }).toStrictEqual({
      ready: [
        'hyperdrive[0] HYPERDRIVE',
        'services[0] IMAGES_API',
        'durable_objects.bindings[0] REPOS',
        'secrets_store_secrets[0] STRIPE_KEY',
        'kv_namespaces[0] CACHE',
        'images IMAGES',
      ],
      manual: [
        'triggers.crons',
        'services[1] SELF',
        'vars PUBLIC_ORIGIN',
        'env.staging.hyperdrive[0] HYPERDRIVE',
      ],
      unsupported: ['durable_objects.bindings[1] SESSIONS'],
      notNeeded: ['main', 'assets ASSETS'],
    });

    // Names and shapes, never what a value is.
    for (const value of [
      'hunter2',
      '0123456789abcdef',
      'fedcba98765',
      'forge.example.com',
      'abcdefabcdef',
    ]) {
      expect(out).not.toContain(value);
    }

    expect(out).toContain('the dev script passes `--turbopack` to `next dev`');
    expect(out).toContain('getCloudflareContext() in app/api/repos/route.ts');
    // What `upwind dev` and `upwind build` bind, as they bind it: not the three defaults alone.
    expect(out).toContain(
      'bind a local store under each name deploy.storage and deploy.bindings give',
    );
    expect(out).not.toContain('have only UPWIND_KV');
    expect(out).toContain('bunx upwind deploy --dry-run');
    expect(snapshot(dir, OPEN_NEXT)).toStrictEqual(OPEN_NEXT);
  });

  it('needs none of OpenNext’s own bindings, and imports cloudflare:workers where a build can', async () => {
    const dir = written({
      ...OPEN_NEXT,
      'components/account.tsx': "import { getCloudflareContext } from '@opennextjs/cloudflare';\n",
      '.open-next/worker.js': 'getCloudflareContext();\n',
      'wrangler.jsonc': `{
  "name": "forge",
  "services": [{ "binding": "WORKER_SELF_REFERENCE", "service": "forge" }],
  "r2_buckets": [{ "binding": "NEXT_INC_CACHE_R2_BUCKET", "bucket_name": "cache" }],
  "d1_databases": [{ "binding": "NEXT_TAG_CACHE_D1", "database_id": "x" }, { "binding": "DB", "database_id": "y" }],
  "durable_objects": { "bindings": [{ "name": "NEXT_CACHE_DO_QUEUE", "class_name": "DOQueueHandler" }] },
}
`,
    });

    await expect(runMigrate(options(dir, { dryRun: true }))).resolves.toBe(0);

    const report = await readWrangler(dir, true);
    const items = report === undefined || 'why' in report ? [] : report.report.items;

    expect(items.map(({ name, readiness }) => [name, readiness])).toStrictEqual([
      ['WORKER_SELF_REFERENCE', 'not-needed'],
      ['NEXT_CACHE_DO_QUEUE', 'not-needed'],
      ['NEXT_INC_CACHE_R2_BUCKET', 'not-needed'],
      ['NEXT_TAG_CACHE_D1', 'not-needed'],
      ['DB', 'ready'],
    ]);

    const out = said.join('\n');

    expect(out).toContain(
      'getCloudflareContext() in app/api/repos/route.ts, components/account.tsx, which',
    );
    expect(out).toContain("await import(/* turbopackIgnore: true */ 'cloudflare:workers')");
    expect(out).not.toContain("import { env } from 'cloudflare:workers'");
    // Found by name, as a store is: the import is for what the SDK has no accessor for.
    expect(out).toContain("`service('NAME')` or `durableObject('NAME')`");
    expect(out).toContain('next.config.ts calls initOpenNextCloudflareForDev()');
  });

  it('binds the stores the app has rather than new, empty ones, each as deploy.bindings takes it', async () => {
    const dir = written({
      ...OPEN_NEXT,
      'wrangler.jsonc': `{
  "name": "forge",
  "kv_namespaces": [
    { "binding": "SESSIONS", "id": "abcdefabcdefabcdefabcdefabcdefab" },
    { "binding": "PROVISIONED" },
  ],
  "r2_buckets": [
    { "binding": "UPLOADS", "bucket_name": "uploads" },
    { "binding": "MEDIA", "bucket_name": "media-eu", "jurisdiction": "eu" },
  ],
  "d1_databases": [{ "binding": "DB", "database_name": "forge", "database_id": "y" }],
}
`,
    });

    await expect(runMigrate(options(dir, { dryRun: true }))).resolves.toBe(0);

    const report = await readWrangler(dir);
    const items = report === undefined || 'why' in report ? [] : report.report.items;

    expect(items.map(({ name, readiness, binding }) => [name, readiness, binding])).toStrictEqual([
      [
        'SESSIONS',
        'ready',
        { type: 'kv', id: '<the id at kv_namespaces[0].id in wrangler.jsonc>' },
      ],
      ['PROVISIONED', 'manual', undefined],
      ['UPLOADS', 'ready', { type: 'r2', bucket: 'uploads' }],
      ['MEDIA', 'ready', { type: 'r2', bucket: 'media-eu', jurisdiction: 'eu' }],
      [
        'DB',
        'ready',
        { type: 'd1', id: '<the id at d1_databases[0].database_id in wrangler.jsonc>' },
      ],
    ]);

    const out = said.join('\n');

    expect(out).toContain('MEDIA: {"type":"r2","bucket":"media-eu","jurisdiction":"eu"},');
    expect(out).toContain('it names no id: take it from the Cloudflare dashboard');
    expect(out).toContain('its migrations stay with `wrangler d1 migrations apply`');
    // An id is the account's to say, and is read where it is.
    expect(out).not.toContain('abcdefabcdef');
  });

  it('says how to add the SDK that takes the place of a store, and what it finds locally', async () => {
    const given = options(written(OPEN_NEXT), { dryRun: true });

    await expect(runMigrate(given)).resolves.toBe(0);

    const out = said.join('\n');

    expect(out).toContain("the default import of '@stayingupwind/sdk/kv', '/blob' or '/db'");
    // What it finds locally: the stores the configuration names, and no other.
    expect(out).toContain('a name neither gives is undefined there');
    expect(out).toMatch(/`bun add @stayingupwind\/sdk@\d[^`]*`, in the app's directory/u);
  });

  it('says ready only of the kinds deploy.bindings binds', async () => {
    const report = await readWrangler(written(OPEN_NEXT));
    const kinds =
      report === undefined || 'why' in report
        ? []
        : report.report.items.flatMap((item) =>
            item.readiness === 'ready' ? [item.binding?.['type']] : [],
          );

    expect(kinds.length).toBeGreaterThan(0);
    expect(
      kinds.filter((kind) => !(EXISTING_BINDING_KINDS as readonly unknown[]).includes(kind)),
    ).toStrictEqual([]);
  });

  it('leaves a wrapped config and a wrapped dev script alone, with the steps to take, and keeps the build with webpack', async () => {
    const dir = written(COMPLEX);

    await expect(runMigrate(options(dir, { apply: true }))).resolves.toBe(0);

    const out = said.join('\n');

    expect(read(dir, 'next.config.mjs')).toBe(COMPLEX['next.config.mjs']);
    expect(JSON.parse(read(dir, 'package.json'))).toMatchObject({
      scripts: { dev: 'dotenv -e .env.local -- next dev', build: 'upwind build --webpack' },
    });
    expect(out).toContain('next.config.mjs has no one object this can add to safely');
    // The build keeps its bundler, in the script and in the checks that follow: `upwind build`
    // passes --webpack on, and a Turbopack build would not be this app's.
    expect(
      [
        'the dev script is `dotenv -e .env.local -- next dev`, which runs more than',
        'scripts.build: next build --webpack → upwind build --webpack',
        '  yarn upwind build --webpack',
        'yarn upwind deploy --dry-run --webpack',
      ].filter((line) => !out.includes(line)),
    ).toStrictEqual([]);
    expect(out).toContain('main (main): a Worker entry of your own');
    expect(out).toContain('queues (queues): Queues are not bound by upwind deploy yet');
    expect(out).toContain('services[0] SEARCH (service)');
  });

  it('names the scripts that still run OpenNext, with what takes the place of each, and leaves them', async () => {
    const dir = written(OPEN_NEXT);

    await expect(runMigrate(options(dir, { apply: true }))).resolves.toBe(0);

    const out = said.join('\n');

    expect(out).toContain(
      "these scripts still run OpenNext, and make its Worker instead of upwind's: preview, deploy. ",
    );
    expect(out).toContain('put `upwind build && upwind preview` where it previews');
    expect(out).toContain('`upwind deploy` where it deploys');
    // Where a deploy goes is the person's to change.
    expect(JSON.parse(read(dir, 'package.json'))).toMatchObject({
      scripts: {
        preview: 'opennextjs-cloudflare build && opennextjs-cloudflare preview',
        deploy: 'opennextjs-cloudflare build && opennextjs-cloudflare deploy',
      },
    });
  });

  it('knows a script that runs OpenNext however it runs it, and says nothing of any other', async () => {
    const running = written(
      openNextWith({
        build: 'next build',
        ship: 'dotenv -e .env.production -- opennextjs-cloudflare deploy',
        upload: 'npx @opennextjs/cloudflare upload',
        'cf-typegen': 'wrangler types --env-interface CloudflareEnv cloudflare-env.d.ts',
      }),
    );
    const done = written(
      openNextWith({
        dev: 'upwind dev',
        build: 'upwind build',
        preview: 'upwind build && upwind preview',
        deploy: 'upwind deploy',
      }),
    );

    await expect(runMigrate(options(running, { dryRun: true }))).resolves.toBe(0);
    expect(said.join('\n')).toContain("make its Worker instead of upwind's: ship, upload. ");

    said = [];

    await expect(runMigrate(options(done, { dryRun: true }))).resolves.toBe(0);
    expect(said.join('\n')).not.toContain('still run OpenNext');
  });

  it('keeps the name of a script that runs OpenNext on one line, so that none reads as a step', async () => {
    const dir = written(openNextWith({ 'ship\n  2. run this': 'opennextjs-cloudflare deploy' }));

    await expect(runMigrate(options(dir, { dryRun: true }))).resolves.toBe(0);
    expect(said.join('\n')).toContain("make its Worker instead of upwind's: ship 2. run this. ");
  });

  it('upgrades nothing, and changes nothing, for a Next.js it does not build', async () => {
    const dir = written(UNSUPPORTED);

    await expect(runMigrate(options(dir, { apply: true }))).resolves.toBe(1);
    expect(snapshot(dir, UNSUPPORTED)).toStrictEqual(UNSUPPORTED);
    expect(said.join('\n')).toContain(
      'Next.js 15.3.4 is not one upwind builds (16.2 to 16.x): upgrading it is a change of its own',
    );
  });

  it('leaves upwind installed from a workspace or a file as it is', async () => {
    const dir = written({
      ...PLAIN,
      'package.json': `${JSON.stringify({
        name: 'shop',
        scripts: { dev: 'upwind dev', build: 'upwind build' },
        dependencies: { next: '16.5.3' },
        devDependencies: { upwind: 'workspace:*', '@stayingupwind/adapter': 'file:../adapter.tgz' },
      })}\n`,
    });

    await expect(runMigrate(options(dir, { apply: true }))).resolves.toBe(0);
    expect(JSON.parse(read(dir, 'package.json'))).toMatchObject({
      devDependencies: { upwind: 'workspace:*', '@stayingupwind/adapter': 'file:../adapter.tgz' },
    });
    expect(said.join('\n')).toContain(
      "Your app doesn't specify a version. Upwind needs 24.10 or later.",
    );
    expect(said.join('\n')).toContain(
      'upwind is installed from `workspace:*`, which is left as it is',
    );
  });

  it('leaves a package a catalog of the workspace above gives, and says what to set there', async () => {
    const version = String(await ownVersion());
    const web = {
      name: 'web',
      scripts: { dev: 'upwind dev', build: 'upwind build' },
      dependencies: { next: 'catalog:', upwind: 'catalog:' },
      devDependencies: { '@stayingupwind/adapter': 'catalog:build' },
    };
    const app = (upwind: string, adapter: string): string => {
      const dir = written({
        ...MONOREPO,
        'pnpm-workspace.yaml': `packages:\n  - 'apps/*'\ncatalog:\n  next: 16.5.3\n  upwind: ${upwind}\ncatalogs:\n  build:\n    '@stayingupwind/adapter': ${adapter}\n`,
        'apps/web/package.json': `${JSON.stringify(web)}\n`,
      });
      return path.join(dir, 'apps/web');
    };
    const older = app('^0.7.0', '0.7.0');

    await expect(runMigrate(options(older, { apply: true }))).resolves.toBe(0);
    expect(JSON.parse(read(older, 'package.json'))).toStrictEqual(web);
    expect(said.join('\n')).toContain(
      `upwind uses \`catalog:\`. Keep that entry and set upwind to ${version} in the workspace catalog before installing`,
    );
    expect(said.join('\n')).toContain(
      `@stayingupwind/adapter uses \`catalog:build\`. Keep that entry and set @stayingupwind/adapter to ${version}`,
    );

    said = [];

    const current = app(version, version);

    await expect(runMigrate(options(current))).resolves.toBe(0);
    expect(said.join('\n')).not.toContain('Keep that entry');
  });

  it('names the app to run it in at a workspace’s root, and works in the app', async () => {
    const dir = written(MONOREPO);

    await expect(runMigrate(options(dir, { apply: true }))).resolves.toBe(1);
    expect(snapshot(dir, MONOREPO)).toStrictEqual(MONOREPO);
    expect(said.join('\n')).toContain(
      `run it in the app instead: \`upwind migrate ${path.relative(process.cwd(), path.join(dir, 'apps/web'))}\``,
    );

    said = [];

    const app = path.join(dir, 'apps/web');

    await expect(runMigrate(options(app, { apply: true }))).resolves.toBe(0);
    expect(said.join('\n')).toContain('Workspace root: ../..');
    expect(read(dir, 'package.json')).toBe(MONOREPO['package.json']);
  });
});

describe('a script rewritten for upwind', () => {
  it('keeps the flags upwind takes, and leaves any other to the person', () => {
    expect(rewriteScript('dev', 'next dev -p 4000 -H 0.0.0.0')).toStrictEqual({
      script: 'upwind dev -p 4000 -H 0.0.0.0',
    });
    expect(rewriteScript('dev', 'next dev --port=4000 site')).toStrictEqual({
      script: 'upwind dev --port=4000 site',
    });
    expect(rewriteScript('build', 'next build')).toStrictEqual({ script: 'upwind build' });
    expect(rewriteScript('dev', 'upwind dev')).toStrictEqual({ script: 'upwind dev' });

    for (const script of [
      'next dev --experimental-https',
      'NODE_OPTIONS=x next dev',
      'next dev && x',
    ]) {
      expect(rewriteScript('dev', script)).toHaveProperty('manual');
    }
  });
});

/** PLAIN, with this build script in place of `next build`. */
function builtWith(build: string): Fixture {
  const manifest = JSON.parse(PLAIN['package.json'] ?? '{}') as {
    scripts: Record<string, string>;
  };
  return {
    ...PLAIN,
    'package.json': `${JSON.stringify({ ...manifest, scripts: { ...manifest.scripts, build } }, undefined, 2)}\n`,
  };
}

describe('an app that is built with webpack', () => {
  let said: string[];

  beforeEach(() => {
    said = [];
    const keep = (text: string): void => {
      said.push(text);
    };
    vi.spyOn(console, 'log').mockImplementation(keep);
    vi.spyOn(console, 'error').mockImplementation(keep);
    vi.spyOn(console, 'warn').mockImplementation(keep);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps --webpack on the build script, which `upwind build` passes on, and not on dev', () => {
    expect(rewriteScript('build', 'next build --webpack')).toStrictEqual({
      script: 'upwind build --webpack',
    });
    expect(rewriteScript('build', 'next build site --webpack')).toStrictEqual({
      script: 'upwind build site --webpack',
    });
    expect(rewriteScript('build', 'next build --webpack --debug')).toHaveProperty('manual');
    expect(rewriteScript('dev', 'next dev --webpack')).toHaveProperty('manual');
    expect(buildDirectory('next build --webpack site')).toBe('site');
    expect(buildDirectory('next build site --webpack')).toBe('site');
    expect(buildDirectory('next build --webpack')).toBeUndefined();
  });

  it('keeps the shell continuation before --webpack without inventing a directory', () => {
    const script = 'next build \\\n  --webpack';

    expect(rewriteScript('build', script)).toStrictEqual({
      script: 'upwind build \\\n  --webpack',
    });
    expect(buildsWithWebpack(script)).toBe(true);
    expect(buildDirectory(script)).toBeUndefined();
  });

  it('keeps the flag outside a command substitution without inventing a literal directory', () => {
    for (const script of [
      'next build $(pwd) --webpack',
      'next build "$(dirname "$(pwd)")" --webpack',
      'upwind build `pwd` --webpack',
    ]) {
      expect(buildsWithWebpack(script)).toBe(true);
      expect(buildDirectory(script)).toBeUndefined();
    }

    expect(buildsWithWebpack('next build $(echo --webpack)')).toBe(false);
    expect(buildsWithWebpack('echo $(next build --webpack) && next build')).toBe(false);
    expect(buildsWithWebpack('next build $(pwd) && echo --webpack')).toBe(false);
  });

  it('tells a webpack build from the script, wrapped or not, and from no other flag', () => {
    for (const script of [
      'next build --webpack',
      "next build '--webpack'",
      'upwind build "--webpack"',
      '(next build --webpack)',
      'next build --webpack>build.log',
      'next build --webpack # $(unfinished',
      'next build --webpack # unmatched `',
      'next build "web #1" --webpack',
      'next build web#1 --webpack',
      'upwind build --webpack',
      'next build site --webpack',
      'dotenv -- next build --webpack',
      'prisma generate && next build --webpack',
      './node_modules/.bin/next build --webpack',
    ]) {
      expect([script, buildsWithWebpack(script)]).toStrictEqual([script, true]);
    }
    for (const script of [
      'next build',
      'upwind build',
      'next build --webpack-stats',
      'next build # --webpack',
      'next build -- --webpack',
      'next build > --webpack',
      'next build "site --webpack app"',
      'next build\necho --webpack',
      'next dev --webpack && next build',
      'next build && next export --webpack',
      'next build; webpack --webpack',
      'wrapper --webpack -- next build',
      'connext build --webpack',
    ]) {
      expect([script, buildsWithWebpack(script)]).toStrictEqual([script, false]);
    }

    // No build script at all: nothing names a bundler, so the build is as Next.js chooses.
    expect(buildsWithWebpack()).toBe(false);
  });

  it('is migrated to `upwind build --webpack`, and checked and planned with webpack too', async () => {
    const fixture = builtWith('next build --webpack');
    const dir = written(fixture);

    await expect(runMigrate(options(dir, { apply: true }))).resolves.toBe(0);

    const out = said.join('\n');

    expect(read(dir, 'package.json')).toContain('"build": "upwind build --webpack"');
    expect(
      [
        'scripts.build: next build --webpack → upwind build --webpack',
        '  pnpm upwind build --webpack',
        '  pnpm upwind deploy --dry-run --webpack',
      ].filter((line) => !out.includes(line)),
    ).toStrictEqual([]);
    expect(out).not.toContain('does not take');
  });

  it('checks the project named by the script and keeps quoted flags out of its path', async () => {
    const dir = written({
      ...builtWith(`next build '--webpack' "my site & docs"`),
      'my site & docs/next.config.mjs': 'export default {}',
    });

    await expect(runMigrate(options(dir, { apply: true }))).resolves.toBe(0);

    const out = said.join('\n');

    expect(read(dir, 'my site & docs/next.config.mjs')).toContain('adapterPath');
    expect(out).toContain("pnpm upwind build --webpack 'my site & docs'");
    expect(out).toContain("pnpm upwind preview 'my site & docs' --check");
    expect(out).toContain("pnpm upwind deploy 'my site & docs' --dry-run --webpack");
    expect(buildDirectory("upwind build '--webpack'")).toBeUndefined();
  });

  it('keeps a parenthesized directory in both the migration and the new dev script', async () => {
    const dir = written({
      'package.json': JSON.stringify({
        scripts: { build: 'next build "web (legacy)" --webpack' },
        dependencies: { next: '^16.0.0' },
      }),
      'web (legacy)/next.config.mjs': 'export default {}',
    });

    await expect(runMigrate(options(dir, { apply: true }))).resolves.toBe(0);

    expect(read(dir, 'web (legacy)/next.config.mjs')).toContain('adapterPath');
    expect(JSON.parse(read(dir, 'package.json'))).toMatchObject({
      scripts: { dev: 'upwind dev "web (legacy)"', build: 'upwind build "web (legacy)" --webpack' },
    });
  });

  it('keeps redirection targets out of the build, preview and deployment plan', async () => {
    const dir = written(builtWith('next build --webpack >build.log'));

    await expect(runMigrate(options(dir, { apply: true }))).resolves.toBe(0);

    const out = said.join('\n');

    expect(read(dir, 'package.json')).toContain('"build": "upwind build --webpack >build.log"');
    expect(out).toContain('  pnpm upwind build --webpack\n');
    expect(out).toContain('  pnpm upwind preview --check\n');
    expect(said).toContain('  pnpm upwind deploy --dry-run --webpack');
    expect(buildDirectory('next build site --webpack 2>> "build log"')).toBe('site');
    expect(buildDirectory('next build --webpack ">build.log"')).toBe('>build.log');
  });

  it('leaves the checks of an app built with Turbopack as they were', async () => {
    const dir = written(PLAIN);

    await expect(runMigrate(options(dir, { dryRun: true }))).resolves.toBe(0);

    const out = said.join('\n');

    expect(out).toContain('  pnpm upwind build\n');
    expect(said).toContain('  pnpm upwind deploy --dry-run');
    expect(out).not.toContain('--webpack');
  });
});

describe('`upwind migrate` on the command line', () => {
  it('prints one JSON report and writes nothing without --apply; `init` is the same command', () => {
    const dir = written(PLAIN);
    const result = spawnSync(process.execPath, [CLI, 'init', dir, '--json'], {
      encoding: 'utf8',
      env: { ...process.env, UPWIND_TELEMETRY_DISABLED: '1' },
    });
    const parsed = JSON.parse(result.stdout) as Record<string, unknown>;

    expect(result.status).toBe(0);
    expect(parsed).toMatchObject({ command: 'init', ok: true, applied: false });
    expect(parsed['changes']).toHaveLength(3);
    expect(snapshot(dir, PLAIN)).toStrictEqual(PLAIN);
  });

  it('refuses --dry-run and --apply together', () => {
    expect(() => parseMigrateRequest(['--dry-run', '--apply'])).toThrow(/give one/u);
  });
});
