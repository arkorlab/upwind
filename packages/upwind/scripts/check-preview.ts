import assert from 'node:assert/strict';
import { spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import {
  CHECKS,
  cliOf,
  CONFIG_FILE,
  copyFixture,
  homeOf,
  packAll,
  succeed,
} from './check-deploy-build.ts';

/**
 * `upwind preview` as an application outside this workspace runs it: the packages packed as a
 * release packs them — the CLI as its built `dist/`, with the stack it serves on and the Workers it
 * ships bundled into it — and `fixtures/next-minimal` copied and installed from them with npm, then
 * built with `upwind build`. Then:
 *
 * - `upwind preview --check`, which asks every route and file of the build once, as a deployment's
 *   edge has to answer it, and the paths `deploy.checks` names;
 * - `upwind preview`, served on a free port, asked over HTTP for the home page, each of those
 *   paths and an image the edge has to transform, then stopped with SIGINT: it has to end on its
 *   own, and its port with it;
 * - `upwind build` as Vercel runs it, on a Node.js older than upwind's.
 *
 * Then the same project is built where a Worker may hold less than it weighs, as an application past
 * the platform's limit is built, and `upwind preview --check` asks all of it again: the split nobody
 * configured, from `upwind build` to an answer from each of its Functions.
 *
 * The copy asks a preview for what a deploy gives beside the build: a database bound by name, and
 * images transformed (`deploy.storage`, `deploy.images`) — the latter by Miniflare's binding, whose
 * encoder an installed project has to be able to load.
 *
 * Nothing here holds a credential, so it runs wherever a pull request runs.
 *
 *   node scripts/check-preview.ts --out <dir>
 */

const VERSION = 'v1';

function say(text: string): void {
  console.log(`check-preview: ${text}`);
}
/** How long a check may take: every route and file of the build, asked one after another. */
const CHECK_MS = 600_000;
/** How long a preview may take to start serving; its stack bundles nothing, but workerd starts. */
const START_MS = 120_000;
/** How long a stopped preview may take to end. */
const STOP_MS = 30_000;
/** What a preview says once it serves, with where. */
const SERVING = /^upwind: serving \S+ at (\S+)/mu;
/** What a preview says of a build made without the runtime cache's host, which `upwind build` puts in. */
const NO_CACHE_HOST = "built without the runtime cache's host";
const OK = 200;
const SERVER_ERROR = 500;
const KIB = 1024;
/** What each of the routes added to the copy weighs, in KiB. */
const HEAVY_KIB = 1536;
/** How much of what the project weighs in one Function a Worker may hold when it has to be split. */
const TIGHT = 0.9;
/** The Functions the routes are in, among all of a build's. */
const APP_FUNCTION = /^app(?:-\d+)?$/u;
/** A PNG of one red pixel, which the edge is asked for as WebP. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);
/** `/_next/image` for it, at a width and quality Next.js allows by default. */
const PIXEL_IMAGE = `/_next/image?url=${encodeURIComponent('/pixel.png')}&w=64&q=75`;

/** Adds to the copy's deploy section. */
async function configureDeploy(
  dir: string,
  more: Readonly<Record<string, unknown>>,
): Promise<void> {
  const file = path.join(dir, CONFIG_FILE);
  const config = JSON.parse(await readFile(file, 'utf8')) as {
    readonly deploy?: Readonly<Record<string, unknown>>;
  };
  const deploy = { ...config.deploy, ...more };
  await writeFile(file, `${JSON.stringify({ ...config, deploy }, undefined, 2)}\n`);
}

/** The copy given a file to transform, and a deploy section that binds a database and Images. */
async function withStorageAndImages(dir: string): Promise<void> {
  await mkdir(path.join(dir, 'public'), { recursive: true });
  await writeFile(path.join(dir, 'public', 'pixel.png'), PIXEL);
  await configureDeploy(dir, { storage: { UPWIND_D1: 'd1' }, images: true });
}

/**
 * The copy given two routes of a megabyte and a half each. Nearly all the fixture weighs is Next.js,
 * which every Worker carries, and with nothing else to divide no limit below that whole would leave
 * room for its heaviest route.
 *
 * Each is a path to check, which a preview asks as a visitor would: every other Route Handler it
 * asks for its methods, straight of the Function the build says it is in.
 */
async function withHeavyRoutes(dir: string): Promise<void> {
  const checks: (string | { readonly path: string; readonly expect: readonly number[] })[] = [
    ...CHECKS,
  ];
  for (const name of ['heavy-a', 'heavy-b']) {
    const text = name.repeat((HEAVY_KIB * KIB) / name.length);
    const file = path.join(dir, 'app', 'api', name, 'route.js');
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(
      file,
      `export function GET(request) {\n  return new Response(\`\${request.url} ${text}\`);\n}\n`,
    );
    checks.push({ path: `/api/${name}`, expect: [OK] });
  }
  await configureDeploy(dir, { checks });
}

/** Ask the build once: it has to pass, and say nothing of a missing cache host. */
function checkOnce(dir: string): void {
  const result = spawnSync(process.execPath, [cliOf(dir), 'preview', dir, '--check'], {
    cwd: dir,
    encoding: 'utf8',
    env: process.env,
    timeout: CHECK_MS,
  });
  if (result.error !== undefined) {
    throw result.error;
  }
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  assert.equal(result.status, 0, `upwind preview --check exited ${String(result.status)}`);
  assert.ok(
    !`${result.stdout}${result.stderr}`.includes(NO_CACHE_HOST),
    'the build has no runtime cache host',
  );
}

/** One answer of `upwind inspect --json`, as much of it as is asked of here. */
interface InspectedAnswer {
  readonly request?: string;
  readonly status?: number;
  readonly edge?: { readonly decision?: string; readonly raw?: string };
}

/**
 * `upwind inspect /` of the build, as the packed command runs it: one JSON object on stdout, two
 * answers, each read from what the edge said of it. The home page is prerendered, so a browser's
 * navigation to it is composed from its stored shell — and is said to be only where the navigation
 * reaches the stack as a browser sends it, `sec-fetch-mode: navigate` and all.
 */
function inspectOnce(dir: string): void {
  const result = spawnSync(process.execPath, [cliOf(dir), 'inspect', '/', dir, '--json'], {
    cwd: dir,
    encoding: 'utf8',
    env: process.env,
    timeout: START_MS,
  });
  if (result.error !== undefined) {
    throw result.error;
  }
  process.stderr.write(result.stderr);
  assert.equal(result.status, 0, `upwind inspect exited ${String(result.status)}`);
  const inspected = JSON.parse(result.stdout) as {
    readonly answers?: readonly InspectedAnswer[];
  };
  const answers = inspected.answers ?? [];
  assert.equal(answers.length, 2, 'upwind inspect answered twice');
  for (const answer of answers) {
    assert.ok((answer.status ?? SERVER_ERROR) < SERVER_ERROR, 'upwind inspect / was answered');
  }
  const navigation = answers.find((answer) => answer.request === 'browser navigation GET');
  assert.equal(
    navigation?.edge?.decision,
    'shell',
    `upwind inspect / says a browser's navigation was answered ${navigation?.edge?.raw ?? 'with no account of the edge'}, not from the stored shell`,
  );
}

/**
 * `upwind migrate --dry-run` of the installed project, as the packed command runs it: one JSON object
 * on stdout, nothing written. What it reads a Wrangler configuration with has to load from `dist/`.
 */
function migrateDryRun(dir: string): void {
  const result = spawnSync(process.execPath, [cliOf(dir), 'migrate', dir, '--dry-run', '--json'], {
    cwd: dir,
    encoding: 'utf8',
    env: process.env,
    timeout: START_MS,
  });
  if (result.error !== undefined) {
    throw result.error;
  }
  process.stderr.write(result.stderr);
  assert.equal(result.status, 0, `upwind migrate --dry-run exited ${String(result.status)}`);
  const report = JSON.parse(result.stdout) as { readonly applied?: boolean };
  assert.equal(report.applied, false, 'upwind migrate --dry-run wrote nothing');
}

/** A Node.js older than any upwind runs on, that npm can bring for one run. */
const OLD_NODE = 'node@22';

/** The packed command on that Node.js. */
function runOnOldNode(
  dir: string,
  args: readonly string[],
  env: Readonly<Record<string, string>> = {},
): SpawnSyncReturns<string> {
  // Vercel runs an entire next build, including compilation and prerendering. It needs the
  // integration budget even when the version refusal needs only the CLI startup budget.
  const timeout = args[0] === 'build' ? CHECK_MS : START_MS;
  const result = spawnSync('npx', ['--yes', '-p', OLD_NODE, 'node', cliOf(dir), ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout,
  });
  if (result.error !== undefined) {
    throw new Error(
      `upwind ${args[0] ?? ''} on ${OLD_NODE} failed with a ${String(timeout)} ms limit`,
      {
        cause: result.error,
      },
    );
  }
  process.stderr.write(result.stderr);
  return result;
}

/**
 * The packed command on a Node.js too old for it, which npm and npx run it on with a warning: it has
 * to say which one it needs and what to run, in its one JSON object too, rather than fail to parse.
 */
function refuseOldNode(dir: string): void {
  const refused = runOnOldNode(dir, ['deploy', dir, '--dry-run', '--json']);
  assert.equal(refused.status, 1, `upwind on ${OLD_NODE} exited ${String(refused.status)}`);
  const report = JSON.parse(refused.stdout) as {
    readonly diagnostics?: { readonly stage?: string; readonly next?: string };
  };
  assert.equal(report.diagnostics?.stage, 'unsupported-node');
  // Never `upwind deploy` without the `--dry-run` it was given.
  assert.match(report.diagnostics.next ?? '', /^npx --yes .* upwind <the command and arguments/u);
  for (const args of [['--version'], ['migrate', '--version'], ['migrate', '--help']]) {
    assert.equal(
      runOnOldNode(dir, args).status,
      0,
      `upwind ${args.join(' ')} answers on ${OLD_NODE}`,
    );
  }
}

/** A file trace Vercel reads, which `next build` writes where no adapter is named. */
const VERCEL_TRACE = path.join('.next', 'next-server.js.nft.json');

/**
 * `upwind build` as Vercel runs it for a project on that Node.js: the project's own `next build`,
 * which runs there. Everything the command loads on the way has to run there with it. It replaces
 * the build in `.next`, so it comes after what reads that one.
 */
async function buildOnVercel(dir: string): Promise<void> {
  const result = runOnOldNode(dir, ['build', dir], { VERCEL: '1' });
  process.stdout.write(result.stdout);
  assert.equal(
    result.status,
    0,
    `upwind build on Vercel with ${OLD_NODE} exited ${String(result.status)}`,
  );
  await access(path.join(dir, VERCEL_TRACE));
}

/** Serve the build, ask it, and stop it with SIGINT: it ends, and its port is let go. */
async function serveAndStop(dir: string): Promise<void> {
  // The CLI itself, not a launcher before it, so that the signal reaches the process that serves.
  const child = spawn(process.execPath, [cliOf(dir), 'preview', dir, '-p', '0'], {
    cwd: dir,
    env: process.env,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(child, 'exit') as Promise<[number | null, NodeJS.Signals | null]>;
  try {
    const site = await servedAt(child.stdout, exited);
    say(`serving at ${site.href}`);
    const home = await fetch(site);
    assert.equal(home.status, OK, `/ was answered ${String(home.status)}`);
    assert.ok((await home.text()).includes(homeOf(VERSION)), '/ is not the build that was made');
    for (const asked of CHECKS) {
      const response = await fetch(new URL(asked, site), { redirect: 'manual' });
      await response.body?.cancel();
      assert.ok(response.status < SERVER_ERROR, `${asked} was answered ${String(response.status)}`);
    }
    const image = await fetch(new URL(PIXEL_IMAGE, site), {
      headers: { accept: 'image/webp,image/*,*/*;q=0.8' },
    });
    await image.arrayBuffer();
    assert.equal(image.status, OK, `the image was answered ${String(image.status)}`);
    assert.equal(image.headers.get('content-type'), 'image/webp', 'the image was not transformed');
    child.kill('SIGINT');
    const [code, signal] = await within(exited, STOP_MS, 'the preview did not end on SIGINT');
    assert.equal(signal, null, `the preview ended on ${String(signal)}, not on its own`);
    assert.equal(code, 0, `the preview exited ${String(code)} on SIGINT`);
    await assert.rejects(fetch(site), 'the preview still answers once it ended');
    say('stopped on SIGINT, and its port with it');
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
    }
  }
}

/** Where the preview says it serves, read from what it prints; it may not end first. */
async function servedAt(stdout: NodeJS.ReadableStream, exited: Promise<unknown>): Promise<URL> {
  const output = { printed: '' };
  const found = new Promise<URL>((resolve) => {
    stdout.on('data', (chunk: Buffer) => {
      process.stdout.write(chunk);
      output.printed += chunk.toString('utf8');
      const match = SERVING.exec(output.printed);
      if (match?.[1] !== undefined) {
        resolve(new URL(match[1]));
      }
    });
  });
  return within(
    Promise.race([found, endedFirst(exited, output)]),
    START_MS,
    'the preview did not serve in time',
  );
}

/** A preview that ended, which it should not have before it served. */
async function endedFirst(
  exited: Promise<unknown>,
  output: { readonly printed: string },
): Promise<never> {
  await exited;
  throw new Error(`the preview ended before it served:\n${output.printed}`);
}

async function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  const { promise: late, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    reject(new Error(what));
  }, ms);
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** What each Function that holds routes weighs, as the build recorded it. */
async function appFunctions(dir: string): Promise<{ name: string; bytes: number }[]> {
  const file = path.join(dir, '.arkor', 'dependencies.json');
  const record = JSON.parse(await readFile(file, 'utf8')) as Readonly<
    Record<string, { readonly size: { readonly bytes: number } }>
  >;
  return Object.entries(record)
    .filter(([name]) => APP_FUNCTION.test(name))
    .map(([name, { size }]) => ({ name, bytes: size.bytes }));
}

/**
 * The project built again where a Worker may hold a tenth less than it weighs, and asked again. That
 * is an application past the platform's limit without the minutes one takes to build. Nothing in the
 * project says that it may be split, so what splits it is the command's own default.
 */
async function splitOnceTooLarge(dir: string): Promise<void> {
  const [one, ...others] = await appFunctions(dir);
  assert.ok(one !== undefined && others.length === 0, 'the project fits in one Function');
  const limit = Math.floor(one.bytes * TIGHT);
  process.env['UPWIND_FUNCTION_LIMIT_BYTES'] = String(limit);
  succeed(process.execPath, [cliOf(dir), 'build', dir], dir);
  const split = await appFunctions(dir);
  assert.ok(split.length > 1, 'an application over the limit was left in one Function');
  for (const { name, bytes } of split) {
    assert.ok(bytes <= limit, `${name} is ${String(bytes)} bytes, over the ${String(limit)} given`);
  }
  checkOnce(dir);
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { out: { type: 'string' } }, strict: true });
  if (values.out === undefined) {
    throw new Error('usage: check-preview.ts --out <dir>');
  }
  const out = path.resolve(values.out);
  process.env['NEXT_TELEMETRY_DISABLED'] = '1';
  await packAll(out);
  const dir = await copyFixture(out, VERSION);
  await withStorageAndImages(dir);
  await withHeavyRoutes(dir);
  say('installing and building');
  succeed('npm', ['install', '--no-audit', '--no-fund'], dir);
  succeed(process.execPath, [cliOf(dir), 'build', dir], dir);
  succeed(process.execPath, ['check-browser-polyfills.mjs'], dir);
  say('checking the build once');
  checkOnce(dir);
  say('inspecting /');
  inspectOnce(dir);
  say('migrating, as a dry run');
  migrateDryRun(dir);
  say(`running on ${OLD_NODE}`);
  refuseOldNode(dir);
  say('serving it');
  await serveAndStop(dir);
  say(`building as on Vercel, on ${OLD_NODE}`);
  await buildOnVercel(dir);
  say('building it where a Worker may hold less, and checking that build');
  await splitOnceTooLarge(dir);
}

await main();
