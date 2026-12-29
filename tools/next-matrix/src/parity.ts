import { readFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { checkStack, type CspNonceSetting, startStack } from '@stayingupwind/local';

import { run } from './command.ts';
import { nextServer, withServer } from './next-server.ts';
import { type Ask, differencesOf } from './parity-answers.ts';

/**
 * An application's answers as a deployment, held to `next start`'s, under each setting that changes
 * how a path is read (`fixtures/next-parity/settings.js`).
 *
 * A base path, a slash at the end of a path, `i18n` and a proxy each move the path a page is found by
 * and the one a rule is asked of, in Next.js's router and in the edge's, the Function's and the Node.js
 * server's. A setting is right alone in each of them long before all are right together: a page asked
 * for by its locale was not found in the Function alone, in an application with `i18n` alone, of one
 * kind alone. So each setting is built three times — for Cloudflare, for Node.js and for `next start`
 * — and every request is asked of all three.
 */

const ADAPTER = fileURLToPath(new URL('../../../packages/adapter/dist/index.js', import.meta.url));
const OUT_DIR = '.arkor';
/** The hosts the fixture's rules tell apart. */
const HOSTNAMES = ['example.test', 'www.example.test'];
/** How many differences are told of one setting: where one thing is wrong, it is wrong of many paths. */
const TOLD = 20;
/** The site's opt-in to a nonce: its pages, rules and all, are then checked as such a project's. */
const NONCE: CspNonceSetting = { mode: 'enforce', strictDynamic: false };

interface Fixture {
  readonly settings: readonly string[];
  readonly asksOf: (setting: string) => readonly Ask[];
}

/** `settings.js` of the fixture. */
interface Settings {
  readonly SETTINGS: Readonly<Record<string, { readonly i18n?: unknown }>>;
  readonly LOCALES_SINCE: readonly [major: number, minor: number];
}

async function installedNext(app: string): Promise<readonly [major: number, minor: number]> {
  const manifest = path.join(app, 'node_modules', 'next', 'package.json');
  const { version } = JSON.parse(await readFile(manifest, 'utf8')) as { readonly version: string };
  const [major = 0, minor = 0] = version.split('.', 2).map(Number);
  return [major, minor];
}

/** The requests of the fixture, and the settings that can be compared on the Next.js it has. */
async function fixtureAt(app: string): Promise<Fixture> {
  const module = (name: string): Promise<unknown> =>
    import(pathToFileURL(path.join(app, name)).href);
  const { LOCALES_SINCE, SETTINGS } = (await module('settings.js')) as Settings;
  const { asksOf } = (await module('asks.js')) as Pick<Fixture, 'asksOf'>;
  const [major, minor] = await installedNext(app);
  const [sinceMajor, sinceMinor] = LOCALES_SINCE;
  const readsLocales = major > sinceMajor || (major === sinceMajor && minor >= sinceMinor);
  const settings = Object.entries(SETTINGS)
    .filter(([, { i18n }]) => i18n === undefined || readsLocales)
    .map(([name]) => name);
  return { settings, asksOf };
}

/** The application built under a setting, each build in a directory of its own. */
interface Builds {
  readonly app: string;
  readonly env: Readonly<Record<string, string>>;
  readonly cloudflare: string;
  readonly node: string;
}

async function built(app: string, setting: string): Promise<Builds> {
  const next = path.join(app, 'node_modules', 'next', 'dist', 'bin', 'next');
  const env = { PARITY: setting };
  const build = async (extra: Readonly<Record<string, string>>): Promise<void> => {
    await run(process.execPath, [next, 'build'], app, { env: { ...env, ...extra } });
  };
  const kept = async (name: string): Promise<string> => {
    const to = path.join(app, `${OUT_DIR}-${setting}-${name}`);
    await rename(path.join(app, OUT_DIR), to);
    return to;
  };
  await build({ NEXT_ADAPTER_PATH: ADAPTER });
  const cloudflare = await kept('cloudflare');
  await build({ NEXT_ADAPTER_PATH: ADAPTER, UPWIND_BUILD_TARGET: 'node' });
  const node = await kept('node');
  // Last, and left in place: `next start` serves the build in `.next`.
  await build({});
  return { app, env, cloudflare, node };
}

/** What a deployment's own check finds of the build, for a project with a nonce and one without. */
async function checkedAlone(
  bundleDir: string,
  cspNonce: CspNonceSetting | undefined,
): Promise<string[]> {
  const stack = await startStack({ bundleDir, cspNonce, backstage: true });
  try {
    const { failures } = await checkStack(stack, { visitors: 'one' });
    const as = cspNonce === undefined ? '' : ' with a nonce';
    return failures.map((failure) => `the check${as}: ${failure.path}: ${failure.reason}`);
  } finally {
    await stack.dispose();
  }
}

async function comparedWithNext(builds: Builds, asks: readonly Ask[]): Promise<string[]> {
  const { app, cloudflare, env, node } = builds;
  const problems: string[] = [];
  const server = {
    args: [path.join(node, 'node', 'server.mjs')] as const,
    cwd: app,
    env: { HOSTNAME: '127.0.0.1', PORT: '0' },
    listening: /native server listening on (http:\/\/\S+)/u,
  };
  // By that name: Next.js writes any loopback address so into the URL it hands a proxy, and one told
  // to listen on `127.0.0.1` takes each rewrite of its proxy for a rewrite to another host.
  await withServer(nextServer(app, ['start'], env, 'localhost'), async (next) => {
    await withServer(server, async (served) => {
      const stack = await startStack({ bundleDir: cloudflare, hostnames: HOSTNAMES });
      try {
        const tested = [
          { name: 'Cloudflare', origin: stack.url },
          { name: 'Node.js', origin: served },
        ];
        // One at a time: an answer kept of one is what the next is given, here as there.
        for (const ask of asks) problems.push(...(await differencesOf(ask, next, tested)));
      } finally {
        await stack.dispose();
      }
    });
  });
  return problems;
}

/** What does not hold under one setting, the first of it told and the rest counted. */
async function settingHolds(app: string, setting: string, asks: readonly Ask[]): Promise<string[]> {
  const builds = await built(app, setting);
  const problems = [
    ...(await comparedWithNext(builds, asks)),
    ...(await checkedAlone(builds.cloudflare, undefined)),
    ...(await checkedAlone(builds.cloudflare, NONCE)),
  ];
  const more = problems.length - TOLD;
  return [
    ...problems.slice(0, TOLD).map((problem) => `${setting}: ${problem}`),
    ...(more > 0 ? [`${setting}: and ${String(more)} more`] : []),
  ];
}

export async function parityHolds(
  _bundle: unknown,
  _dependencies: unknown,
  out: string,
): Promise<string[]> {
  const app = path.dirname(out);
  const { asksOf, settings } = await fixtureAt(app);
  const problems: string[] = [];
  for (const setting of settings) {
    problems.push(...(await settingHolds(app, setting, asksOf(setting))));
  }
  return problems;
}
