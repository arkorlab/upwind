import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The results behind "See example results" on the landing page: what the released `upwind try` said
 * about three apps, kept whole in `src/content/example-reports.json`. The page reads that file and
 * runs nothing.
 *
 *     node scripts/example-report.mjs [directory for the logs]
 *
 * It makes the apps in a temporary directory, runs `upwind try --json` on each with the `upwind` this
 * project has installed, and writes the file. It takes about two minutes and needs npm's registry,
 * Google Fonts and Git; it signs in nowhere and deploys nothing. Everything a run printed is written
 * to the directory for the logs, whatever the run came to.
 *
 * The apps are made for this. `success` is what `create-next-app` writes, unchanged. `failure` is the
 * same app as OpenNext runs it, with a KV namespace that one route reads. `stopped` is the same app on
 * a Next.js that Upwind does not build. Whatever a run says is what is kept: where one comes to
 * another verdict than its name, nothing is written, and the logs say why.
 *
 * Run it again after moving this project to another `upwind`, and read the difference. The file says
 * which release answered, and so does the page. `example-report.test.mjs` fails where the page has no
 * words for something a report holds.
 */

const SITE = fileURLToPath(new URL('..', import.meta.url));
const CLI = path.join(SITE, 'node_modules/upwind/dist/cli.js');
const OUTPUT = path.join(SITE, 'src/content/example-reports.json');

const CREATE_NEXT_APP = '16.5.3';
const EXPECTED = { success: 'works', failure: 'fails', stopped: 'stopped' };

const OPENNEXT_FILES = {
  'open-next.config.ts': `import { defineCloudflareConfig } from "@opennextjs/cloudflare";

export default defineCloudflareConfig();
`,
  'next.config.ts': `import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

const nextConfig: NextConfig = {};

export default nextConfig;

initOpenNextCloudflareForDev();
`,
  'wrangler.jsonc': `{
  "name": "opennext-app",
  "main": ".open-next/worker.js",
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["nodejs_compat"],
  "assets": { "directory": ".open-next/assets", "binding": "ASSETS" },
  "kv_namespaces": [{ "binding": "VISITS", "id": "00000000000000000000000000000000" }]
}
`,
  'cloudflare-env.d.ts': `interface CloudflareEnv {
  VISITS: KVNamespace;
}
`,
  'app/api/visits/route.ts': `import { getCloudflareContext } from "@opennextjs/cloudflare";

export async function GET() {
  const { env } = getCloudflareContext();
  const visits = Number((await env.VISITS.get("count")) ?? 0) + 1;
  await env.VISITS.put("count", String(visits));
  return Response.json({ visits });
}
`,
};

/** What each app has otherwise than `create-next-app` made it. */
const APPS = {
  success: { directory: 'my-app', files: {}, edit: (manifest) => manifest },
  failure: {
    directory: 'opennext-app',
    files: OPENNEXT_FILES,
    // The build loads the handler, but only a request reaches getCloudflareContext().
    paths: ['/api/visits'],
    edit: (manifest) => ({
      ...manifest,
      scripts: {
        ...manifest.scripts,
        preview: 'opennextjs-cloudflare build && opennextjs-cloudflare preview',
        deploy: 'opennextjs-cloudflare build && opennextjs-cloudflare deploy',
      },
      dependencies: { ...manifest.dependencies, '@opennextjs/cloudflare': '^1.21.2' },
      devDependencies: { ...manifest.devDependencies, wrangler: '^4.50.0' },
    }),
  },
  stopped: {
    directory: 'next-15-app',
    files: {},
    edit: (manifest) => ({
      ...manifest,
      dependencies: { ...manifest.dependencies, next: '15.5.0' },
      devDependencies: {
        ...manifest.devDependencies,
        eslint: '^9',
        'eslint-config-next': '15.5.0',
      },
    }),
  },
};

/** Nobody's name, no telemetry, and none of this machine's settings for npm or Git. */
function environment(home) {
  const { PATH, HTTPS_PROXY, HTTP_PROXY, NO_PROXY, NODE_EXTRA_CA_CERTS } = process.env;
  const passed = { PATH, HTTPS_PROXY, HTTP_PROXY, NO_PROXY, NODE_EXTRA_CA_CERTS };
  return {
    ...Object.fromEntries(Object.entries(passed).filter(([, value]) => value !== undefined)),
    HOME: home,
    GIT_AUTHOR_NAME: 'example',
    GIT_AUTHOR_EMAIL: 'example@example.com',
    GIT_COMMITTER_NAME: 'example',
    GIT_COMMITTER_EMAIL: 'example@example.com',
    NEXT_TELEMETRY_DISABLED: '1',
    UPWIND_TELEMETRY_DISABLED: '1',
  };
}

async function make(root, env, { directory, files, edit }) {
  const app = path.join(root, directory);
  const run = (command, args) =>
    execFileSync(command, args, { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'] });
  execFileSync(
    'npx',
    [
      '--yes',
      `create-next-app@${CREATE_NEXT_APP}`,
      directory,
      '--yes',
      '--use-npm',
      '--skip-install',
      '--disable-git',
    ],
    { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const manifest = path.join(app, 'package.json');
  const edited = edit(JSON.parse(await readFile(manifest, 'utf8')));
  await writeFile(manifest, `${JSON.stringify(edited, null, 2)}\n`);
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(app, name)), { recursive: true });
    await writeFile(path.join(app, name), text);
  }
  run('npm', ['install', '--package-lock-only', '--ignore-scripts']);
  run('git', ['init', '--quiet']);
  run('git', ['add', '--all']);
  run('git', ['commit', '--quiet', '--message', 'The app']);
  return app;
}

/** What `upwind try` says of one app, started from the directory that holds it. */
async function tried(root, env, name, logs) {
  const app = await make(root, env, APPS[name]);
  const { stdout, stderr } = spawnSync(
    process.execPath,
    [
      CLI,
      'try',
      path.basename(app),
      '--json',
      ...(APPS[name].paths ?? []).flatMap((route) => ['--path', route]),
    ],
    { cwd: root, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  await writeFile(path.join(logs, `${name}.json`), stdout);
  await writeFile(path.join(logs, `${name}.stderr.log`), stderr);
  const report = JSON.parse(stdout);
  if (report.verdict !== EXPECTED[name]) {
    throw new Error(`${name}: the verdict is ${report.verdict}. What it printed is in ${logs}`);
  }
  if (execFileSync('git', ['status', '--porcelain'], { cwd: app, encoding: 'utf8' }) !== '') {
    throw new Error(`${name}: the app is not as it was committed`);
  }
  // Which machine this ran on is no part of the example.
  delete report.diagnostics;
  for (const place of [root, tmpdir(), homedir()]) {
    if (stdout.includes(place)) {
      throw new Error(`${name}: the report names ${place}, a directory of this machine`);
    }
  }
  // The report leaves out what the reader of an example does not know: the app's own Next.js.
  const { dependencies } = JSON.parse(await readFile(path.join(app, 'package.json'), 'utf8'));
  return { next: dependencies.next, report };
}

async function main() {
  const logs = process.argv[2] ?? (await mkdtemp(path.join(tmpdir(), 'upwind-example-logs-')));
  await mkdir(logs, { recursive: true });
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'upwind-example-')));
  const env = environment(root);
  const runs = {};
  try {
    for (const name of Object.keys(APPS)) {
      runs[name] = await tried(root, env, name, logs);
      console.log(`${name}: ${runs[name].report.verdict}`);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  const { version } = JSON.parse(
    await readFile(path.join(SITE, 'node_modules/upwind/package.json'), 'utf8'),
  );
  await writeFile(
    OUTPUT,
    `${JSON.stringify({ upwind: version, node: process.versions.node, createNextApp: CREATE_NEXT_APP, runs }, null, 2)}\n`,
  );
}

await main();
