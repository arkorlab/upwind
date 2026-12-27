/**
 * Keeps what one `next build` of a generated application hands the adapter, and makes more of it.
 *
 *   node src/saved.ts save <app> [--bundler turbopack|webpack]
 *   node src/saved.ts enlarge <app> <new app> --routes 335
 *
 * `measure.ts --saved` then measures the adapter alone on it, as often as it takes and for as many
 * adapters: the same input each time, without the minutes and the gigabytes of building it again.
 *
 * `enlarge` is for a machine that has not the memory to build the largest applications: Next.js
 * itself held 6 GiB for 127 MiB of server code. The new application has more routes than the build:
 * each of the others is one of the build's, under another name and with one module more, so that no
 * two chunks are the same file. An adapter is handed real chunks, as many bytes of them as an
 * application that large would have. It is not an application to run.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { deserialize, serialize } from 'node:v8';

import { commandEnv } from '../../build-comparison/src/lib/workspace.ts';
import type { AppOptions } from './app.ts';
import { HANDED_FILE, OPTIONS_FILE, readOptions } from './generate.ts';
import { wholeNumber } from './options.ts';

/** A build has one deployment, whatever is done with it afterwards (`replay.ts`). */
export const DEPLOYMENT = { NEXT_DEPLOYMENT_ID: 'dpl_8AiWataLDU3gZGqS16BkY' };

const MIB = 1024 ** 2;
/** One of the generator's routes, as `app.ts` names them. */
const ROUTE = /^\/(?<name>r\d+)(?:\.rsc)?$/u;
/** One that `enlarge` added. */
const ADDED_ROUTE = /^\/k\d+r\d+/u;
/** Above the number of any module Turbopack counted, so that the module added to a chunk is new. */
const FIRST_ADDED_MODULE = 900_000_000;

/** What of an adapter's input is read here; the rest goes along as it is. */
interface Handed {
  readonly projectDir: string;
  readonly config: unknown;
  readonly outputs: { readonly appPages: { readonly pathname: string }[] };
}

function kept(app: string): Handed {
  const file = path.join(app, HANDED_FILE);
  if (!existsSync(file)) throw new Error(`${app} was not saved`);
  return deserialize(readFileSync(file)) as Handed;
}

/** What was kept of the build of `app`, which has to be its own. */
export function savedBuild(app: string): Handed {
  const handed = kept(app);
  // Every path in it is absolute. In a copy of the application, the adapter would read the build of
  // the one it was copied from, and write over what that one has in `.arkor`.
  const built = handed.projectDir;
  if (!existsSync(built) || realpathSync(built) !== realpathSync(app)) {
    throw new Error(`${app} holds a build of ${built}: save one of its own`);
  }
  return handed;
}

async function save(app: string, bundler: string): Promise<void> {
  // Before anything is taken away: a directory without this file is somebody's project.
  await readOptions(app);
  for (const name of ['.next', '.arkor', HANDED_FILE]) {
    rmSync(path.join(app, name), { recursive: true, force: true });
  }
  const env: Record<string, string | undefined> = {
    ...commandEnv(app),
    ...DEPLOYMENT,
    NODE_OPTIONS: undefined,
    NEXT_ADAPTER_PATH: path.join(import.meta.dirname, 'saving-adapter.ts'),
  };
  mkdirSync(env['TMPDIR'] ?? app, { recursive: true });
  const next = path.join(app, 'node_modules', '.bin', 'next');
  const { status } = spawnSync(next, ['build', `--${bundler}`], {
    cwd: app,
    env,
    stdio: 'inherit',
  });
  if (status !== 0 || !existsSync(path.join(app, HANDED_FILE))) {
    throw new Error(`next build ended with ${String(status)}`);
  }
}

/** The files under `directory`, as paths under it. */
function filesOf(directory: string): string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(directory, path.join(entry.parentPath, entry.name)));
}

/** A chunk of Turbopack's with one module more, which nothing requires. */
function withModule(code: string, id: number): string {
  const end = code.lastIndexOf('];');
  if (end === -1) throw new Error('a chunk does not end as Turbopack writes them');
  return `${code.slice(0, end)},${id},(e)=>{e.v(${id})}${code.slice(end)}`;
}

/** `value` with `change` made to all the text in it, the names of its properties too. */
function rewritten<Value>(value: Value, change: (text: string) => string): Value {
  const rewrite = (each: unknown): unknown => {
    if (typeof each === 'string') return change(each);
    if (Array.isArray(each)) return each.map((item) => rewrite(item));
    if (typeof each !== 'object' || each === null) return each;
    return Object.fromEntries(
      Object.entries(each).map(([name, item]) => [change(name), rewrite(item)]),
    );
  };
  return rewrite(value) as Value;
}

/** Replaces a file that may be linked to the build it came from, rather than write through the link. */
function replace(file: string, text: string): void {
  rmSync(file, { force: true });
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

export function enlarge(app: string, out: string, wanted: number): number {
  const read = kept(app);
  if (existsSync(out)) throw new Error(`${out} exists already`);
  const options = JSON.parse(readFileSync(path.join(app, OPTIONS_FILE), 'utf8')) as AppOptions;
  // Its added routes have the names this would give, and their chunks would be written over through
  // the links.
  if (read.outputs.appPages.some(({ pathname }) => ADDED_ROUTE.test(pathname))) {
    throw new Error(`${app} was made larger already: enlarge the one it was made of`);
  }
  // Linked, not copied: a build of an application this large is, and is only added to. All but what
  // is written last: `measure.ts` and `replay.ts` take no application without those files, and so
  // none that this did not finish.
  mkdirSync(out);
  const linked = readdirSync(app).filter((name) => name !== OPTIONS_FILE && name !== HANDED_FILE);
  execFileSync('cp', ['-al', ...linked.map((name) => path.join(app, name)), out]);
  // Next.js names every file by its real path, which `app` and `out` need not be.
  const root = realpathSync(out);
  const handed = rewritten(read, (text) => text.replaceAll(read.projectDir, root));
  const { appPages } = handed.outputs;
  const own = [...new Set(appPages.flatMap(({ pathname }) => ROUTE.exec(pathname)?.[1] ?? []))];
  const server = path.join(out, '.next', 'server');
  const chunks = path.join(server, 'chunks', 'ssr');
  if (own.length === 0 || !existsSync(chunks)) {
    throw new Error('only the pages of a Turbopack build are added to');
  }
  const chunkNames = readdirSync(chunks).filter((name) => name.endsWith('.js'));
  const names = new Map<string, string>();
  for (let at = 0; own.length + names.size < wanted; at += 1) {
    const route = own[at % own.length] ?? '';
    names.set(`k${Math.floor(at / own.length) + 1}${route}`, route);
  }
  for (const [at, [name, route]] of [...names].entries()) {
    const renamed = (text: string): string => text.replaceAll(route, name);
    for (const chunk of chunkNames.filter((each) => each.includes(route))) {
      const code = readFileSync(path.join(chunks, chunk), 'utf8');
      writeFileSync(path.join(chunks, renamed(chunk)), withModule(code, FIRST_ADDED_MODULE + at));
    }
    for (const file of filesOf(path.join(server, 'app', route))) {
      const code = readFileSync(path.join(server, 'app', route, file), 'utf8');
      replace(path.join(server, 'app', name, renamed(file)), renamed(code));
    }
    // The directory of the application may have the name of a route in its own.
    const renamedInside = (text: string): string => text.split(root).map(renamed).join(root);
    for (const page of appPages.filter(({ pathname }) => ROUTE.exec(pathname)?.[1] === route)) {
      appPages.push(rewritten(page, renamedInside));
    }
  }
  for (const file of [
    path.join(server, 'app-paths-manifest.json'),
    path.join(out, '.next', 'app-path-routes-manifest.json'),
  ]) {
    const manifest = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
    for (const [name, route] of names) {
      const value = manifest[`/${route}/page`];
      if (value !== undefined) manifest[`/${name}/page`] = value.replaceAll(route, name);
    }
    replace(file, JSON.stringify(manifest));
  }
  writeFileSync(path.join(out, HANDED_FILE), serialize(handed));
  const routes = own.length + names.size;
  const enlarged: AppOptions = { ...options, routes };
  writeFileSync(path.join(out, OPTIONS_FILE), `${JSON.stringify(enlarged, null, 2)}\n`);
  return routes;
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    options: { bundler: { type: 'string', default: 'turbopack' }, routes: { type: 'string' } },
    allowPositionals: true,
  });
  const [command, app, out] = positionals.map((each, at) => (at === 0 ? each : path.resolve(each)));
  if (command === 'save' && app !== undefined && out === undefined) {
    await save(app, values.bundler);
  } else if (command === 'enlarge' && app !== undefined && out !== undefined) {
    const routes = enlarge(app, out, wholeNumber('routes', values.routes ?? ''));
    const code = filesOf(path.join(out, '.next', 'server')).filter((file) => file.endsWith('.js'));
    const bytes = code.reduce(
      (total, file) => total + readFileSync(path.join(out, '.next', 'server', file)).byteLength,
      0,
    );
    process.stdout.write(
      `${out}: ${routes} routes, ${(bytes / MIB).toFixed(0)} MiB of server code\n`,
    );
  } else {
    process.stderr.write(
      'usage: node src/saved.ts save <app> [--bundler turbopack|webpack]\n' +
        '       node src/saved.ts enlarge <app> <new app> --routes <number>\n',
    );
    process.exit(2);
  }
}
