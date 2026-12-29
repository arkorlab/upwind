import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  UPWIND_BUILD_NODE_CONTAINERS_ENV,
  UPWIND_BUILD_SPLIT_BY_SIZE_ENV,
  UPWIND_BUILD_SPLIT_ROUTING_ENV,
  UPWIND_CACHE_HOST_MODULE_ENV,
  UPWIND_LOCAL_RESOURCES_ENV,
  UPWIND_WORKFLOW_WORLD_MODULE_ENV,
} from '@stayingupwind/core/paas';
import { note } from '@stayingupwind/telemetry';

import { prepareAuth } from '../auth/prepare.ts';
import { cacheHostModuleFor } from '../deploy/cache-host.ts';
import { shippedCacheHost, shippedWorkflowWorld } from '../deploy/shipped.ts';
import { ADAPTER_PACKAGE, ADAPTER_PATH_ENV, resolveAdapterPath } from '../dev/adapter.ts';
import { explain } from '../explain.ts';
import { localChecks } from '../local-checks.ts';
import { moduleVersion, ownVersion } from '../manifest.ts';
import { finishJson, jsonOutput, setJson, toJson } from '../output.ts';
import { resolveFromProject } from '../resolve-from-project.ts';
import { localResourcesEntry, PROJECT_DIR_ENV } from '../resources/entry-path.ts';
import { noteBuildOutput } from '../telemetry.ts';
import { terminal } from '../terminal.ts';
import type { BuildOptions } from './args.ts';
import { noteFailedBuild } from './failed.ts';
import { memoryHere } from './killed.ts';
import { sentenceOf, tableOf } from './report-text.ts';
import { isVercelsOwnBuild } from './vercel.ts';
import { BuildWatch, type EndedBuild } from './watch.ts';

/**
 * `upwind build` — the project's own `next build`, with the adapter named.
 *
 * That is the whole of it. The bundle is the adapter's work and the build is Next.js's; what was
 * missing was only the one thing `upwind dev` already does, which is to say *which* adapter, from the
 * project rather than from wherever this CLI is installed.
 *
 * With one exception, and it is about somebody else's build: on Vercel this command names nothing
 * (`isVercelsOwnBuild`). That is half of what a project deployed to both places needs; the other
 * half is its own `next.config`, which outranks this and is nothing this process can see.
 *
 * A child process rather than an import, because `next build` is a program: it decides `NODE_ENV`,
 * runs workers, prints for a terminal and ends the process itself. Wrapping it means running it, and
 * this run ends the way that one did.
 */

/** Where the project's own Next.js keeps its command, as its own manifest declares it. */
async function nextCommand(projectDir: string): Promise<string> {
  const manifestPath = resolveFromProject(projectDir, 'next/package.json');
  if (manifestPath === undefined) {
    throw new Error(
      `no \`next\` is installed in ${projectDir} — \`upwind build\` builds the project's own Next.js, so install it there first`,
    );
  }
  // `bin` rather than a path into `next/dist`: the package says where its command is, and a release
  // that moves it says so there.
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
    bin?: string | Record<string, string>;
  };
  const bin = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin?.['next'];
  if (bin === undefined) {
    throw new Error(`the \`next\` installed in ${projectDir} declares no \`next\` command`);
  }
  return path.join(path.dirname(manifestPath), bin);
}

/**
 * `NODE_OPTIONS` for the build: whatever the environment already asked for, and then the publisher.
 *
 * Appended rather than assigned. A project that runs its builds with `--max-old-space-size` or a
 * loader of its own said so on purpose, and a build that silently dropped it would fail in a way
 * that looks nothing like this line.
 */
function nodeOptionsWith(imported: string): string {
  const asked = process.env['NODE_OPTIONS']?.trim();
  const ours = `--import ${imported}`;
  return asked === undefined || asked === '' ? ours : `${asked} ${ours}`;
}

/** What an application reads its storage through. A project without it cannot ask for any. */
const READER_PACKAGE = '@stayingupwind/sdk';

/** What pnpm calls the reader's directory in a store, whoever in the tree depends on it. */
const READER_IN_STORE = '@stayingupwind+sdk@';

/**
 * Can anything in this project reach the reader?
 *
 * Resolution from the project answers for a project that depends on it, which is nearly all of them,
 * and under npm and Yarn it answers for one that reaches it through a package of its own as well,
 * since those hoist. pnpm does not hoist: a shared package that depends on the reader has it in a
 * store, reachable by the code that imports it and not from the application's own directory. So the
 * store is looked at too — from here upwards, because in a workspace it belongs to the repository
 * rather than to the project.
 *
 * Wrong in the harmless direction, if it is wrong: a store higher up that holds the reader for some
 * other project costs this one a runtime it does not use, which is what every build did before this
 * gate existed.
 */
function readsStorage(projectDir: string): boolean {
  if (resolveFromProject(projectDir, READER_PACKAGE) !== undefined) {
    return true;
  }
  let at = path.resolve(projectDir);
  for (;;) {
    try {
      const store = readdirSync(path.join(at, 'node_modules', '.pnpm'));
      if (store.some((entry) => entry.startsWith(READER_IN_STORE))) {
        return true;
      }
    } catch {
      // No store here, or none this may read. Either way the answer is not here.
    }
    const up = path.dirname(at);
    if (up === at) {
      return false;
    }
    at = up;
  }
}

/**
 * What the build is told about the project's storage, and nothing at all for a project that has no
 * way to read it.
 *
 * Storage costs a build something: a runtime process in the worker that renders, and — since a
 * directory of it belongs to one runtime — that worker being the only one, which the adapter arranges
 * from `UPWIND_LOCAL_RESOURCES`. Neither is worth a project that never asks for storage, and whether
 * it can ask is a question with an answer (`readsStorage`).
 */
function storageEnv(projectDir: string): Record<string, string> {
  if (!readsStorage(projectDir)) {
    return {};
  }
  return {
    [PROJECT_DIR_ENV]: projectDir,
    // Read by the adapter, in the child, while Next.js loads the config.
    [UPWIND_LOCAL_RESOURCES_ENV]: '1',
    ...(process.versions['bun'] === undefined && {
      NODE_OPTIONS: nodeOptionsWith(localResourcesEntry()),
    }),
  };
}

function buildPreloads(
  adapterEnv: Readonly<Record<string, string>>,
  skipRootHelp: boolean,
): string[] {
  const preload: string[] = [];
  // Bun takes its storage preload on the command line instead of through NODE_OPTIONS.
  if (process.versions['bun'] !== undefined && adapterEnv[UPWIND_LOCAL_RESOURCES_ENV] === '1') {
    preload.push('--preload', fileURLToPath(localResourcesEntry()));
  }
  if (!skipRootHelp && !jsonOutput()) {
    // Run only in the build we launch. NODE_OPTIONS would also preload this in unrelated tools.
    const hints = new URL(
      import.meta.url.endsWith('.ts') ? './root-hints-entry.ts' : './root-hints-entry.js',
      import.meta.url,
    );
    if (process.versions['bun'] === undefined) {
      preload.push('--import', hints.href);
    } else {
      preload.push('--preload', fileURLToPath(hints));
    }
  }
  return preload;
}

/**
 * The target a build was asked for, for its telemetry: one of the two there are, `default` where none
 * was asked for, and `other` for anything else — `UPWIND_BUILD_TARGET` is read before the adapter
 * refuses what it does not know, and what it said is not reported.
 */
export function targetKind(target: string | undefined): string {
  if (target === undefined) {
    return 'default';
  }
  return target === 'node' || target === 'cloudflare' ? target : 'other';
}

/**
 * How a build is run, where it is not `upwind build`'s own: `upwind deploy` builds the same way,
 * with three differences it asks for here.
 */
export interface BuildRun {
  /** The environment the build inherits; this process's own when absent. */
  readonly env?: NodeJS.ProcessEnv | undefined;
  /** Variables set for this build alone, over everything else it is given. */
  readonly extraEnv?: Readonly<Record<string, string>> | undefined;
  /**
   * A build for `upwind deploy`: the adapter always, even on Vercel, since the bundle is the whole
   * point; and no storage while prerendering, so that no page of a deployment is rendered from a
   * development database.
   */
  readonly forDeploy?: boolean | undefined;
}

/**
 * `upwind build`: the build, and then this process ends as the build did.
 */
export async function runBuild(options: BuildOptions): Promise<never> {
  const target = options.target ?? process.env['UPWIND_BUILD_TARGET'];
  if (target === 'node') {
    explain(
      "We'll run `next build` and package a Node.js server in .arkor/node/. Nothing gets deployed.",
    );
  } else if (!isVercelsOwnBuild()) {
    explain(
      "We'll run `next build` and package your app in .arkor/. Nothing gets deployed.",
      'The first build can take a bit.',
    );
  }
  const startedAt = Date.now();
  const { exitCode, report, killed, workersBundle } = await watchedBuild(options, {});
  if (options.report === true) {
    console.log(tableOf(report, options.projectDir, memoryHere()));
  }
  if (exitCode === 0) {
    if (workersBundle === true && !jsonOutput()) {
      const screen = terminal();
      const { preview } = localChecks(options.projectDir);
      if (screen.interactive) {
        console.log('');
        console.log(screen.heading('Your Workers build is ready.'));
        console.log('  Try it locally');
        console.log(`    ${screen.cyan(preview)}`);
      } else {
        console.log(`upwind: Your Workers build is ready. Try it locally with \`${preview}\``);
      }
    }
    // What the build wrote, counted, for this run's telemetry: nothing where no run is reported.
    await noteBuildOutput(options.projectDir, startedAt);
  }
  setJson({ report: toJson(report) });
  await finishJson(exitCode, killed === undefined ? undefined : new Error(killed));
  process.exit(exitCode);
}

/**
 * The runtime cache's host, named to the project's own adapter: every Function the build makes
 * then carries it, as a deployment's does. Where a cache is bound — `upwind preview`, `upwind
 * deploy` — it reads and writes that cache; where none is, it does nothing (`createCacheHost`
 * answers no cache), so the bundle a host without a cache serves is what it was.
 *
 * And beside it the World the Workflow SDK runs on in those same two, for the adapter to register in a
 * project that uses the SDK; it writes nothing of it in any other. A host that names a World of its
 * own keeps it.
 *
 * Nothing where the adapter is not the project's own — one `NEXT_ADAPTER_PATH` names reads no
 * environment and names its own host — nor where a host is named already, by the environment or by
 * the run itself (`upwind deploy`'s build, `run.extraEnv`). Nor, said, where the adapter is of
 * another version than this command: the host is this command's, built against its runtime, and a
 * build bundles it with the adapter's — a build that ran before a host was named should not stop
 * running for one, and a preview or a deploy refuses the two apart regardless.
 */
export async function cacheHostEnv(
  projectDir: string,
  adapter: string | undefined,
  run: BuildRun,
): Promise<Record<string, string>> {
  const named = (process.env[ADAPTER_PATH_ENV] ?? '') !== '';
  const hosted = ((run.env ?? process.env)[UPWIND_CACHE_HOST_MODULE_ENV] ?? '') !== '';
  if (
    adapter === undefined ||
    named ||
    hosted ||
    run.extraEnv?.[UPWIND_CACHE_HOST_MODULE_ENV] !== undefined
  ) {
    return {};
  }
  const [adapterVersion, version] = await Promise.all([moduleVersion(adapter), ownVersion()]);
  if (adapterVersion === undefined || adapterVersion !== version) {
    console.warn(
      `upwind: ${ADAPTER_PACKAGE} ${adapterVersion ?? '(unknown version)'} is installed, and this is upwind ${version ?? '(unknown version)'}, so the Functions are built without the runtime cache's host — install the same version of both`,
    );
    return {};
  }
  const host = await cacheHostModuleFor(await shippedCacheHost(), projectDir, adapter);
  const world = (run.env ?? process.env)[UPWIND_WORKFLOW_WORLD_MODULE_ENV] ?? '';
  return {
    [UPWIND_CACHE_HOST_MODULE_ENV]: host,
    // A config-only native selection may remove this auto-host before workers inherit it.
    UPWIND_BUILD_CACHE_HOST_MODULE: host,
    [UPWIND_WORKFLOW_WORLD_MODULE_ENV]: world === '' ? await shippedWorkflowWorld() : world,
  };
}

/**
 * Whether the adapter a run names is the project's own, by the file each resolves to: a package
 * manager's store, a workspace or a link gives one file more than one path.
 */
function isOwnAdapter(projectDir: string, adapter: string): boolean {
  const own = resolveFromProject(projectDir, ADAPTER_PACKAGE);
  return own !== undefined && resolveFromProject(projectDir, adapter) === own;
}

/**
 * What the project's own adapter is told of where a build's Functions run, which is where this
 * command deploys or previews them. Both send a request to the app Function that holds its route
 * (`UPWIND_BUILD_SPLIT_ROUTING_ENV`), so Go and Rust handlers can have Workers of their own.
 *
 * And routes may be split by size (`UPWIND_BUILD_SPLIT_BY_SIZE_ENV`) in a build that is this
 * command's to serve: any of `upwind deploy`, whichever way the adapter was named, and one of
 * `upwind build` that names no cache host but this command's own (`cacheHost`), which `upwind
 * preview` runs. A host that runs `upwind build` with an adapter or a cache host of its own serves
 * the bundle itself, and says in `functions.split` what it takes.
 *
 * Neither starts a Node Container (`UPWIND_BUILD_NODE_CONTAINERS_ENV`). Another host's build, which
 * names its cache, or a person's who says so, may be for one that does.
 */
function hostEnv(
  projectDir: string,
  adapter: string,
  run: BuildRun,
  cacheHost: Readonly<Record<string, string>>,
): Record<string, string> {
  const named = run.extraEnv?.[ADAPTER_PATH_ENV];
  const own =
    run.forDeploy === true
      ? isOwnAdapter(projectDir, named ?? adapter)
      : named === undefined && (process.env[ADAPTER_PATH_ENV] ?? '') === '';
  if (!own) return {};
  const serves = run.forDeploy === true || cacheHost[UPWIND_CACHE_HOST_MODULE_ENV] !== undefined;
  const elsewhere = [UPWIND_CACHE_HOST_MODULE_ENV, UPWIND_BUILD_NODE_CONTAINERS_ENV].some(
    (name) => ((run.env ?? process.env)[name] ?? '') !== '',
  );
  return {
    [UPWIND_BUILD_SPLIT_ROUTING_ENV]: '1',
    ...(serves && { [UPWIND_BUILD_SPLIT_BY_SIZE_ENV]: '1' }),
    ...(!elsewhere && { [UPWIND_BUILD_NODE_CONTAINERS_ENV]: '0' }),
  };
}

async function buildAdapterEnv(
  projectDir: string,
  adapter: string | undefined,
  native: boolean,
  run: BuildRun,
): Promise<Record<string, string>> {
  if (adapter === undefined) return { [ADAPTER_PATH_ENV]: '' };
  if (native) return { [ADAPTER_PATH_ENV]: adapter };
  const cacheHost = await cacheHostEnv(projectDir, adapter, run);
  return {
    [ADAPTER_PATH_ENV]: adapter,
    ...hostEnv(projectDir, adapter, run, cacheHost),
    ...(run.forDeploy !== true && storageEnv(projectDir)),
    ...cacheHost,
  };
}

/**
 * What `next` is run with: `build`, the bundler where one was asked for, and the directory.
 *
 * `--webpack` and nothing else of `next build`'s (`args.ts`). Next.js chooses its bundler from the
 * command line alone — the variables it also reads are its tests' own (`next/dist/lib/bundler.js`,
 * 16.5.3) — so a build that is to be webpack's has to be told so here.
 */
function nextBuildArgs(options: BuildOptions): string[] {
  return ['build', ...(options.webpack === true ? ['--webpack'] : []), options.projectDir];
}

/** The file descriptor of this process's stderr, which a child given it writes to as well. */
const STDERR_FD = 2;

/** The project's own `next build`, with the adapter named; what it exits with. */
export async function spawnBuild(options: BuildOptions, run: BuildRun = {}): Promise<number> {
  const { exitCode } = await watchedBuild(options, run);
  return exitCode;
}

/**
 * The same, with what the build took, which it says once it has ended. One that fails, or that never
 * starts, is noted beside the bundle an earlier build left.
 */
async function watchedBuild(options: BuildOptions, run: BuildRun): Promise<EndedBuild> {
  const writes = { bundle: false };
  try {
    const ended = await runNextBuild(options, run, writes);
    const { exitCode, report, killed } = ended;
    if (exitCode === 0) console.log(sentenceOf(report));
    if (killed !== undefined) console.error(killed);
    if (exitCode !== 0 && writes.bundle) {
      await noteFailedBuild(options.projectDir);
    }
    return ended;
  } catch (error) {
    if (writes.bundle) {
      await noteFailedBuild(options.projectDir);
    }
    throw error;
  }
}

/** Runs the build, saying in `writes` whether it is one that is to write a Workers bundle. */
async function runNextBuild(
  options: BuildOptions,
  run: BuildRun,
  writes: { bundle: boolean },
): Promise<EndedBuild> {
  const inherited = run.env ?? process.env;
  const target =
    options.target ?? run.extraEnv?.['UPWIND_BUILD_TARGET'] ?? inherited['UPWIND_BUILD_TARGET'];
  if (target === 'node' && run.forDeploy === true) {
    throw new Error(
      'a native Node artifact is started with `upwind start`, not uploaded as Workers',
    );
  }
  const native = target === 'node';
  const vercel = run.forDeploy !== true && !native && isVercelsOwnBuild();
  writes.bundle = !native && !vercel;
  if (vercel) {
    // Said rather than done quietly: what makes this command different from `next build` is the
    // adapter, and a run that names none has to be a run that says why. It says what *this* does and
    // no more — a `next.config` that names an adapter of its own is read later, by Next.js, and this
    // process cannot know what it will find there.
    console.log(
      "upwind: VERCEL is set, so we'll run your usual `next build`. Upwind won't add storage or an adapter. Next.js still uses any adapter you set in `next.config`.",
    );
  }
  const adapter = vercel ? undefined : resolveAdapterPath(options.projectDir);
  if (!vercel && adapter === undefined) {
    // Refused rather than warned about: a build without the adapter is a build that runs to the end
    // and produces no deployment bundle, which is the one thing this command is for.
    throw new Error(
      `${ADAPTER_PACKAGE} is not installed in ${options.projectDir}, and without it a build produces no deployment bundle — install it, or run \`next build\` if that is what you meant`,
    );
  }
  const command = await nextCommand(options.projectDir);
  // The adapter goes in the environment the child inherits, where Next.js reads it as the default for
  // `adapterPath`. A `next.config` that names one of its own still wins, by Next.js's own precedence.
  // What this does *not* see is a `.env` file: Next.js loads those itself, inside the child, and
  // leaves a variable the process already has alone — so an adapter named in `.env` is one this run
  // overrides. Name it in `next.config` or in the environment, which are the two places that win.
  //
  // Which is why a run that names no adapter passes the variable *empty* rather than leaving it out:
  // "leaves alone what the process already has" is what makes an empty one stick, and `.env` would
  // otherwise name an adapter after this run decided there would be none. Next.js reads the variable
  // as `process.env.NEXT_ADAPTER_PATH || undefined` (`config-shared`), so empty is no adapter.
  //
  // The project's storage goes in the same environment, as an import every process of the build runs
  // before anything else: this process cannot publish it for them, and the one that renders pages is
  // where an application asks for it (`storageEnv`, `resources/entry.ts`). Both together or neither:
  // storage is published for an adapter to bind, and a build with no adapter has nothing to bind it.
  //
  // And the runtime cache's host, for the adapter to bundle into every Function (`cacheHostEnv`).
  const adapterEnv = await buildAdapterEnv(options.projectDir, adapter, native, run);
  // Before the child, because the route it mounts has to be on disk when Next.js reads `app`. This
  // runs for a Vercel build too: what that build must not have is upwind's adapter and upwind's
  // storage, and a route the project would need either way is neither of those — leaving it out
  // would make `upwind build` produce a different application depending on where it ran.
  //
  // The secret goes into the child's environment and no further. A production build signs nothing
  // with it, whether or not it has an `AUTH_SECRET` (`@stayingupwind/auth`'s `secret.ts`). It is for a
  // build in another mode, which has the key of the project's development runs.
  const authEnv = await prepareAuth(options.projectDir);
  const preload = buildPreloads(adapterEnv, vercel || options.webpack === true);
  note({
    // What was asked for, and `default` where nothing was: the adapter's own configuration can
    // still choose a target inside the build. What it produced is `build_output`.
    build_target: targetKind(target),
    for_deploy: run.forDeploy === true,
    vercel_build: vercel,
    adapter_from_env: (process.env[ADAPTER_PATH_ENV] ?? '') !== '',
    storage_published: adapterEnv[UPWIND_LOCAL_RESOURCES_ENV] !== undefined,
    cache_host_bundled: adapterEnv[UPWIND_CACHE_HOST_MODULE_ENV] !== undefined,
    split_routing: adapterEnv[UPWIND_BUILD_SPLIT_ROUTING_ENV] !== undefined,
    auth_secret_prepared: Object.keys(authEnv).length > 0,
    has_node_options: (inherited['NODE_OPTIONS'] ?? '').trim() !== '',
  });
  const nextStartedAt = Date.now();
  const watch = new BuildWatch();
  // Use the same runtime as the CLI, without a shebang, a PATH lookup or a shell.
  const child = spawn(process.execPath, [...preload, command, ...nextBuildArgs(options)], {
    cwd: options.projectDir,
    env: {
      ...inherited,
      // Said of this build or of none: one started from within another's, of a second application in
      // the repository say, would otherwise inherit what was said of the first.
      [UPWIND_BUILD_SPLIT_BY_SIZE_ENV]: '',
      ...adapterEnv,
      ...authEnv,
      ...watch.env,
      ...run.extraEnv,
      ...(options.target !== undefined && { UPWIND_BUILD_TARGET: options.target }),
    },
    // Under `--json`, stdout is the result's alone (`output.ts`): the build writes to stderr.
    stdio: jsonOutput() ? ['inherit', STDERR_FD, 'inherit'] : 'inherit',
  });
  // A signal this process is sent is the build's too. Without this, a `kill` on `upwind build` would
  // leave `next build` running — writing into `.next` and `.arkor` with nothing left waiting for
  // it. The terminal's own Ctrl-C reaches both anyway; this is for everything else.
  const forward = (signal: NodeJS.Signals): void => {
    child.kill(signal);
  };
  const onInterrupt = (): void => {
    forward('SIGINT');
  };
  const onTerminate = (): void => {
    forward('SIGTERM');
  };
  process.on('SIGINT', onInterrupt);
  process.on('SIGTERM', onTerminate);
  let ended: EndedBuild;
  try {
    // `events.once` rejects if the child emits `error` instead: a command that never started is a
    // failure of this one.
    await once(child, 'exit');
  } finally {
    process.off('SIGINT', onInterrupt);
    process.off('SIGTERM', onTerminate);
    ended = watch.end(child);
  }
  note({
    next_build_ms: Date.now() - nextStartedAt,
    next_build_exit_code: child.exitCode,
    next_build_signal: child.signalCode,
  });
  return ended;
}
