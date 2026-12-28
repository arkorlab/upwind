import { cp, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  type DeploymentBundle,
  deploymentBundleSchema,
  type WorkerFunctionSpec as FunctionSpec,
} from '@stayingupwind/core/bundle';

import { BUILD_TIMEOUT_MS, run } from './command.ts';
import {
  type Expected,
  FIXTURE_COVERAGE,
  type FixtureCoverage,
  type FixtureName,
} from './coverage.ts';
import { externalOutputHolds } from './external-output.ts';
import { conditionalGoProxyHolds, pathGoProxyHolds } from './go-proxy.ts';
import { goRoutesHold, singleGoRoutesHold } from './go-routes.ts';
import { importInstalledGoSdk } from './go-sdk.ts';
import { instrumentationHolds } from './instrumentation.ts';
import { largePrerenderHolds } from './large-prerender.ts';
import { prerenderOnDemandHolds } from './prerender-on-demand.ts';
import { rustRoutesHold, singleRustRoutesHold } from './rust-routes.ts';
import { checkFixtureVersions, selectFixtures } from './selection.ts';
import { ssh2Holds } from './ssh2.ts';
import { twoslashHolds } from './twoslash.ts';
import { useCacheConcurrencyHolds } from './use-cache-concurrency.ts';
import { webpackHolds } from './webpack.ts';
import { websocketHolds } from './websocket.ts';
import { workerApp } from './worker-function.ts';
import { engineHolds } from './workflow-engine.ts';
import { workflowRuns } from './workflow-run.ts';

/**
 * Builds real applications with real Next.js versions, and holds each build to what the adapter
 * says it does.
 *
 * `packages/adapter/scripts/check-patches.ts` answers most of the same question far more cheaply,
 * by applying each rewrite to the files of a published package. Seven patches are out of its reach
 * because they rewrite what `next build` *writes* rather than what Next.js ships —
 * `turbopack-runtime`, `webpack-runtime`, `turbopack-root`, `wasm-loader`, `runtime-wasm-loader`,
 * `vercel-og`, `workflow-quickjs-modules` — and no amount of reading a tarball produces a Turbopack
 * runtime. Those need a build, which is this.
 *
 * It is also the only thing that checks the other half of the claim: that each patch still finds
 * its file *in a bundle*. A rewrite can apply perfectly to a module no build ever loads, and the
 * `instrumentation` patch's target was exactly that until this was written — it matched Next.js's
 * ESM copy too, which no Function has ever bundled.
 *
 * Each fixture declares the patches a build of it must apply. A patch that stops firing is the
 * failure worth catching: the build still succeeds, the bundle still uploads, and the Function
 * fails at the first request that needs what was not rewritten.
 */

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const FIXTURES = path.join(ROOT, 'fixtures');
const ADAPTER = path.join(ROOT, 'packages', 'adapter', 'dist', 'index.js');
/** What the `next-websocket` application imports the SDK as. */
const SDK = path.join(ROOT, 'packages', 'sdk', 'dist', 'index.js');
const REGISTRY = 'https://registry.npmjs.org';
const MANIFEST = 'package.json';
const MINUTE_MS = 60_000;
/** How much of a failed command's output is worth showing when nothing better can be found in it. */
const TAIL_LINES = 20;
/** The tags whose meaning is "whatever it is today", which is what the matrix means to check. */
const TAGS = new Set(['beta', 'canary', 'latest', 'rc']);
/** Where `next build` leaves what the adapter wrote. */
const OUT_DIR = '.arkor';
/**
 * npm, as something `execFile` can start without a shell: its own JavaScript, run by this Node.
 *
 * The name on `PATH` is a shell script on Unix and a `.cmd` on Windows, and Node will not spawn the
 * second without a shell — which this must not use, since a version read off a registry travels through
 * these arguments. npm ships beside the Node that is running: under `lib/node_modules` on Unix, and
 * beside the executable itself on Windows.
 *
 * Duplicated in `packages/adapter/scripts/check-patches.ts`, deliberately: the two live in different
 * packages, and sharing twenty lines would mean either a tool package the adapter's own scripts depend
 * on or a reach across the workspace. The `npm` name each of them used was duplicated before this was.
 */
async function npmCli(): Promise<string> {
  const beside = path.dirname(process.execPath);
  const candidates = [
    path.join(beside, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(beside, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  for (const candidate of candidates) {
    try {
      await stat(candidate);
      return candidate;
    } catch {
      continue;
    }
  }
  throw new Error(
    `next-matrix: npm was not found beside ${process.execPath}; looked in ${candidates.join(' and ')}`,
  );
}

/** Next.js's own entry in an installed application: JavaScript, and so the same on every platform. */
function nextBin(app: string): string {
  return path.join(app, 'node_modules', 'next', 'dist', 'bin', 'next');
}

type Dependencies = Readonly<
  Record<
    string,
    {
      readonly patches: readonly AppliedPatch[];
      readonly stubs?: readonly string[];
      /** The WebAssembly the Function was given out of its code, each module with the file it was in. */
      readonly compiledWasmModules?: readonly unknown[];
      /** What of the Function's packages no Worker runs, which a build goes on without. */
      readonly warnings?: readonly { readonly package?: string; readonly what: string }[];
      readonly edge?: { readonly patches: readonly AppliedPatch[] };
    }
  >
>;

/** What the adapter recorded of one rewrite: which patch, and the file it rewrote. */
interface AppliedPatch {
  readonly patch: string;
  readonly file: string;
}

/** What a build wrote, as the record names it; anything else is a file of Next.js's own package. */
const BUILD_DIR = '.next/';

/**
 * What else has to be true of a fixture's bundle, beyond its schema. `out` is the directory the
 * adapter wrote, for a check that reads what a Function carries.
 */
type Holds = (
  bundle: DeploymentBundle,
  dependencies: Dependencies,
  out: string,
  bundler?: FixtureCoverage['bundler'],
) => string[] | Promise<string[]>;

interface Fixture extends FixtureCoverage {
  readonly name: string;
  readonly holds: Holds;
}

const DATA_ROUTE = '/_next/data/';
/** A type declaration of a package's, as a Function carries one for TypeScript to read. */
const PACKAGE_DECLARATION = /^node_modules\/.+\.d\.[cm]?ts$/u;

/** Every kind of output the Routers have between them, from one application. */
function minimalHolds(bundle: DeploymentBundle): string[] {
  const problems: string[] = [];
  if (bundle.middleware === undefined) {
    problems.push('no middleware: `proxy.js` should have made one');
  }
  if (bundle.prerenders.length === 0) {
    problems.push('no prerenders: `generateStaticParams` should have made some');
  }
  if (bundle.prerenders.every((one) => one.postponed === undefined)) {
    problems.push('no postponed state: Cache Components should have made a shell to resume');
  }
  // The Pages Router's two data paths, which Next.js emits as different kinds of output:
  // `getServerSideProps` gives an entrypoint, `getStaticProps` a prerender, both named
  // `/_next/data/<buildId>/….json`.
  if (bundle.entrypoints.every((one) => !one.id.includes(DATA_ROUTE))) {
    problems.push('no `_next/data` entrypoint: `getServerSideProps` should have made one');
  }
  if (bundle.prerenders.every((one) => !one.pathname.includes(DATA_ROUTE))) {
    problems.push('no `_next/data` prerender: `getStaticProps` should have made one');
  }
  // From 16.3, the trace of its Node.js route that imports a `.wasm` lists all of `node_modules`.
  const unread = workerApp(bundle).modules.filter((one) => PACKAGE_DECLARATION.test(one.name));
  if (unread.length > 0) {
    problems.push(
      `the app Function carries type declarations nothing reads: ${unread.map((one) => one.name).join(', ')}`,
    );
  }
  return problems;
}

/** The edge runtime, which is bundled apart and has its own copy of everything. */
function edgeHolds(bundle: DeploymentBundle, dependencies: Dependencies): string[] {
  const problems: string[] = [];
  if (bundle.entrypoints.every((one) => one.runtime !== 'edge')) {
    problems.push("no entrypoint on the edge runtime: `runtime = 'edge'` should have made one");
  }
  if (bundle.functions.middleware === undefined) {
    problems.push('no middleware Function: `middleware.js` should have made one');
  }
  for (const [name, one] of Object.entries(dependencies)) {
    if (one.edge === undefined) {
      problems.push(`the ${name} Function has no edge bundle`);
    }
  }
  return problems;
}

const FLOW_ROUTE = '/.well-known/workflow/v1/flow';
/** The module a Function's runtime manifest is shipped as (`function.ts` in the adapter). */
const RUNTIME_MANIFEST_MODULE = 'runtime.json';
/** The routing tables a visitor's request is matched against, which a delivery goes through none of. */
const VISITOR_ROUTING = [
  'beforeMiddleware',
  'middlewareMatchers',
  'beforeFiles',
  'afterFiles',
  'dynamicRoutes',
  'onMatch',
  'fallback',
] as const;
const NODE_VM = /^(?:node:)?vm$/u;
/** The patch that hands the SDK an engine it reads from files (`patches/workflow-quickjs.ts`). */
const ENGINE_PATCH = 'workflow-quickjs-modules';

interface FunctionManifest {
  readonly entrypoints?: readonly { readonly pathname?: string }[];
  readonly routing?: Readonly<Record<string, unknown>>;
}

/**
 * What the workflow Function's own manifest says: that it answers the flow route and nothing else,
 * through none of the rules the application wrote for a visitor's requests. The bundle's
 * `entrypoints` are the application's, so this is read from the Function itself.
 */
async function workflowManifestHolds(out: string, spec: FunctionSpec): Promise<string[]> {
  const module = spec.modules.find((one) => one.name === RUNTIME_MANIFEST_MODULE);
  if (module === undefined) {
    return ['the workflow Function carries no runtime manifest'];
  }
  const manifest = (await readJson(
    path.join(out, 'blobs', module.blob.sha256),
  )) as FunctionManifest;
  const problems: string[] = [];
  const routes = (manifest.entrypoints ?? []).map((one) => one.pathname);
  if (routes.length !== 1 || routes[0] !== FLOW_ROUTE) {
    problems.push(
      `the workflow Function answers ${JSON.stringify(routes)}, not the flow route alone`,
    );
  }
  for (const table of VISITOR_ROUTING) {
    const rules = manifest.routing?.[table];
    if (!Array.isArray(rules) || rules.length > 0) {
      problems.push(
        `the workflow Function's \`${table}\` is not an empty list: a delivery would be routed by it`,
      );
    }
  }
  return problems;
}

/** The Workflow SDK, whose flow route is a Function of its own. */
async function flowHolds(
  bundle: DeploymentBundle,
  dependencies: Dependencies,
  out: string,
): Promise<string[]> {
  const problems: string[] = [];
  if (bundle.workflow?.route !== FLOW_ROUTE) {
    problems.push(`the bundle names no flow route at ${FLOW_ROUTE}`);
  }
  if (bundle.entrypoints.some((one) => one.id.includes(FLOW_ROUTE))) {
    problems.push("the flow route is among the application's entrypoints");
  }
  // `api/runs` asks the SDK's runtime for the runs, and that imports `node:vm`, which the audit
  // refuses of anything else (`workflow-vm.ts`).
  if (dependencies['app']?.stubs?.some((one) => NODE_VM.test(one)) !== true) {
    problems.push("the app Function did not stub the `node:vm` the SDK's runtime imports");
  }
  if (bundle.functions.workflow === undefined) {
    problems.push('no workflow Function: the flow route should have made one');
    return problems;
  }
  return [
    ...problems,
    ...(await workflowManifestHolds(out, bundle.functions.workflow)),
    ...(await workflowRuns(bundle.functions.workflow, out)),
  ];
}

/**
 * The same of a release that reads its engine from files: the workflow Function alone is given them,
 * though the app Function has the runtime that would read them too.
 */
async function workflowHolds(
  bundle: DeploymentBundle,
  dependencies: Dependencies,
  out: string,
): Promise<string[]> {
  const problems = await flowHolds(bundle, dependencies, out);
  // The engine is all the WebAssembly there is in the application.
  const app = dependencies['app'];
  if (
    app?.compiledWasmModules !== undefined ||
    app?.patches.some((applied) => applied.patch === ENGINE_PATCH) === true
  ) {
    problems.push("the app Function carries the SDK's engine");
  }
  return problems;
}

/** The same of a release that has its engine in its own code, as the fixture's own does. */
async function embeddedWorkflowHolds(
  bundle: DeploymentBundle,
  dependencies: Dependencies,
  out: string,
): Promise<string[]> {
  const { workflow } = bundle.functions;
  return [
    ...(await flowHolds(bundle, dependencies, out)),
    ...(workflow === undefined ? [] : await engineHolds(out, workflow)),
  ];
}

/** What each fixture has to show, by name — every name `coverage.ts` has, and no other. */
const HOLDS: Readonly<Record<FixtureName, Holds>> = {
  'next-webpack': webpackHolds,
  'next-go-proxy': conditionalGoProxyHolds,
  'next-go-proxy-path': pathGoProxyHolds,
  'next-go-routes': goRoutesHold,
  'next-rust-routes': rustRoutesHold,
  'next-rust-routes-single': singleRustRoutesHold,
  'next-rust-routes-webpack': rustRoutesHold,
  'next-go-routes-single': singleGoRoutesHold,
  'next-websocket': websocketHolds,
  'next-edge-instrumentation-baseline': instrumentationHolds,
  'next-edge-instrumentation': instrumentationHolds,
  'next-edge-instrumentation-no-own': instrumentationHolds,
  'next-external-output': externalOutputHolds,
  'next-twoslash': twoslashHolds,
  'next-large-prerender-bodies': largePrerenderHolds,
  'next-minimal': minimalHolds,
  'next-edge': edgeHolds,
  'next-workflow': embeddedWorkflowHolds,
  'next-workflow-latest': workflowHolds,
  'next-use-cache-concurrency': useCacheConcurrencyHolds,
  'next-prerender-on-demand': prerenderOnDemandHolds,
  'next-ssh2': ssh2Holds,
  'next-ssh2-webpack': ssh2Holds,
};

/**
 * Every fixture there is: `coverage.ts` says which they are and what each build has to show, and `HOLDS`
 * what else is true of each one's bundle. The names come off the coverage record rather than out of a
 * list here, so what this builds and what a checker reads are the same set by construction.
 *
 * `Object.keys` of a record whose keys are those literals is those literals; TypeScript types it as
 * `string` all the same.
 */
const FIXTURE_LIST: readonly Fixture[] = (Object.keys(FIXTURE_COVERAGE) as FixtureName[]).map(
  (name) => ({ name, ...FIXTURE_COVERAGE[name], holds: HOLDS[name] }),
);

// ─── the versions ────────────────────────────────────────────────────────────

/**
 * A tag is resolved through the registry; anything else is taken as it is. Naming a tag is the
 * point of the matrix: what it checks is then what a user would get today.
 */
async function resolveVersion(wanted: string): Promise<string> {
  if (!TAGS.has(wanted)) {
    return wanted;
  }
  const response = await fetch(`${REGISTRY}/-/package/next/dist-tags`);
  if (!response.ok) {
    throw new Error(`next-matrix: the registry answered ${String(response.status)} for dist-tags`);
  }
  const tags = (await response.json()) as Readonly<Record<string, string>>;
  const version = tags[wanted];
  if (version === undefined) {
    throw new Error(`next-matrix: next has no "${wanted}" tag`);
  }
  return version;
}

// ─── one build ───────────────────────────────────────────────────────────────

interface Outcome {
  readonly fixture: string;
  readonly version: string;
  readonly problems: readonly string[];
}

/** What a failed `execFile` rejected with: an `Error`, with the child's two streams hung off it. */
interface CommandFailure {
  readonly killed?: boolean;
  readonly stderr?: string;
  readonly stdout?: string;
}

function failureOf(error: unknown): CommandFailure {
  return error instanceof Error ? (error as CommandFailure & Error) : {};
}

/**
 * What a failed build was trying to say.
 *
 * A patch that does not fire throws a `PatchError` naming itself, its file and what it expected —
 * which is the whole answer — but Rolldown repeats it once per bundle with a stack under each, so
 * the distinct ones are pulled out and the stacks left behind. `next build` writes to both
 * streams and which one carries the reason depends on where it failed, so both are read.
 */
function explain(error: unknown): string[] {
  const failure = failureOf(error);
  if (failure.killed === true) {
    return [`the build was killed after ${String(BUILD_TIMEOUT_MS / MINUTE_MS)} minutes`];
  }
  // stderr last, because that is where the reason ends up and the tail is what gets shown:
  // `next build`'s progress fills stdout, and a tail of that says only that it was still going.
  const output = `${failure.stdout ?? ''}\n${failure.stderr ?? ''}`.trim();
  if (output === '') {
    return [error instanceof Error ? error.message : String(error)];
  }
  const lines = output.split('\n');
  const patchErrors = [
    ...new Set(
      lines
        .filter((line) => line.includes('PatchError:'))
        .map((line) => line.slice(line.indexOf('PatchError:')).trim()),
    ),
  ];
  return patchErrors.length > 0 ? patchErrors : lines.slice(-TAIL_LINES);
}

/**
 * Every patch the build recorded, in either Function and in either of a Function's two bundles — and,
 * of those, the ones that rewrote something the build itself wrote.
 *
 * That second set is the half no published package can show, and so the half `check-patches.ts` cannot
 * check: a patch that says it reaches `build-output` is held to it here and nowhere else.
 */
function patchesApplied(
  dependencies: Dependencies,
  buildDirectory = BUILD_DIR,
): {
  applied: Set<string>;
  inChunks: Set<string>;
} {
  const applied = new Set<string>();
  const inChunks = new Set<string>();
  const record = ({ patch, file }: AppliedPatch): void => {
    applied.add(patch);
    if (file.startsWith(buildDirectory)) {
      inChunks.add(patch);
    }
  };
  for (const one of Object.values(dependencies)) {
    for (const entry of one.patches) {
      record(entry);
    }
    if (one.edge !== undefined) {
      for (const entry of one.edge.patches) {
        record(entry);
      }
    }
  }
  return { applied, inChunks };
}

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8')) as unknown;
}

/**
 * One name, or exactly one of a group.
 *
 * Exactly one, not at least one: where a coverage entry names the two shapes one patch has across
 * the range, a build reaches whichever its version holds, and both firing means a marker has started
 * claiming what is not its shape — which is the thing naming both is there to catch, not to allow.
 */
function firedOnce(expected: Expected, fired: ReadonlySet<string>, missing: string): string[] {
  if (typeof expected === 'string') {
    return fired.has(expected) ? [] : [`the ${expected} patch ${missing}`];
  }
  const count = expected.filter((name) => fired.has(name)).length;
  return count === 1
    ? []
    : [`${expected.join(' / ')}: exactly one should have ${missing}, ${String(count)} did`];
}

async function checkOutput(fixture: Fixture, app: string): Promise<string[]> {
  const out = path.join(app, OUT_DIR);
  const parsed = deploymentBundleSchema.safeParse(await readJson(path.join(out, 'bundle.json')));
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return [`bundle.json does not parse: ${first?.path.join('.') ?? ''} ${first?.message ?? ''}`];
  }
  // Split builds also write the placement plan beside the per-Function patch reports.
  const report = (await readJson(path.join(out, 'dependencies.json'))) as Dependencies;
  const dependencies = Object.fromEntries(
    Object.entries(report).filter(([name]) => name !== 'plan'),
  );
  const { applied, inChunks } = patchesApplied(dependencies, fixture.buildDirectory);
  const problems = [
    ...fixture.expected.flatMap((patch) => firedOnce(patch, applied, 'applied to nothing')),
    // A patch that fired on Next.js's own file and on nothing this build wrote has lost the half of
    // itself that only a build can show: `check-patches.ts` would still see it fire, and a Function
    // would load a chunk it never rewrote.
    ...fixture.chunks.flatMap((patch) =>
      firedOnce(patch, inChunks, 'rewrote nothing this build wrote'),
    ),
    // An application's build goes on and says so. What is said of a fixture is a use of the module
    // loader, or of a built-in, that this Next.js has and the adapter does not know yet.
    ...Object.entries(dependencies).flatMap(([name, { warnings = [] }]) =>
      warnings.map((warning) => `the ${name} Function goes on without ${JSON.stringify(warning)}`),
    ),
  ];
  return [...problems, ...(await fixture.holds(parsed.data, dependencies, out, fixture.bundler))];
}

/**
 * What a fixture's directory holds that is the fixture, rather than what a build of it left there.
 * `package-lock.json` is among the leavings: it is npm's record of one Next.js, and this copy is
 * about to be given another.
 */
function isFixtureSource(source: string): boolean {
  const name = path.basename(source);
  return (
    name !== 'node_modules' && name !== '.next' && name !== OUT_DIR && name !== 'package-lock.json'
  );
}

/**
 * The fixture, copied out and built with one version of Next.js.
 *
 * A copy rather than the fixture itself, because each version needs its own `node_modules` and two
 * of them in one directory is one of them. `npm` rather than `pnpm`: the fixture is not a
 * workspace package and must not become one — the catalog pins a single Next.js for this
 * repository, which is the very thing the matrix is here to look past.
 */
async function build(fixture: Fixture, version: string, keep: boolean): Promise<Outcome> {
  const work = await mkdtemp(path.join(os.tmpdir(), `upwind-${fixture.name}-`));
  const app = path.join(work, fixture.name);
  try {
    await cp(path.join(FIXTURES, fixture.sourceFixture ?? fixture.name), app, {
      recursive: true,
      filter: (source) => isFixtureSource(source),
    });
    if (fixture.removeOwnInstrumentation === true) {
      await rm(path.join(app, 'instrumentation.js'));
    }
    if (fixture.goProxyFile !== undefined) {
      await cp(path.join(app, fixture.goProxyFile), path.join(app, 'proxy.go'));
    }
    const manifestPath = path.join(app, MANIFEST);
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
      dependencies: Record<string, string>;
    };
    Object.assign(manifest.dependencies, fixture.dependencies, { next: version });
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

    const installDir = fixture.name === 'next-external-output' ? work : app;
    if (installDir === work) {
      // Both the application and its sibling build output resolve dependencies from this real
      // npm workspace. Its marker also gives Next.js the boundary for the external distDir.
      await writeFile(
        path.join(work, MANIFEST),
        `${JSON.stringify({ private: true, workspaces: [fixture.name] }, null, 2)}\n`,
      );
    }
    const installArgs = [await npmCli(), 'install', '--no-audit', '--no-fund'];
    if (fixture.ignoreScripts === true) installArgs.push('--ignore-scripts');
    await run(process.execPath, installArgs, installDir);
    // The Go Proxy fixtures import the SDK as 16.5.1 names it, and still build with the releases
    // before it, which name it `next/go`.
    await importInstalledGoSdk(app, installDir);
    if (fixture.name === 'next-websocket') {
      // Exercise the SDK's built package through its actual exports, without publishing it.
      const sdk = path.join(app, 'node_modules', '@stayingupwind', 'sdk');
      await cp(path.join(ROOT, 'packages', 'sdk', 'dist'), path.join(sdk, 'dist'), {
        recursive: true,
      });
      await cp(path.join(ROOT, 'packages', 'sdk', MANIFEST), path.join(sdk, MANIFEST));
      // Local Durable Objects resolve the project's adapter, including its installed dependencies.
      await symlink(
        path.join(ROOT, 'packages', 'adapter'),
        path.join(app, 'node_modules', '@stayingupwind', 'adapter'),
        'dir',
      );
    }
    // Next.js's own entry under this Node, rather than the launcher npm wrote into `.bin`: that
    // one is a shell script on Unix and a `.cmd` on Windows, and `execFile` runs neither without
    // a shell. The file below is the same JavaScript both of them end up running.
    const buildArgs = [nextBin(installDir), 'build'];
    if (fixture.bundler === 'webpack') buildArgs.push('--webpack');
    await run(process.execPath, buildArgs, app, {
      env: {
        NEXT_ADAPTER_PATH:
          fixture.adapterFile === undefined ? ADAPTER : path.join(app, fixture.adapterFile),
        ...(fixture.adapterFile !== undefined && { UPWIND_MATRIX_ADAPTER: ADAPTER }),
      },
    });
    // These releases are known to carry the replaceable bootstrap. An unknown upstream
    // implementation stays intact until the adapter has checked its browser requirements.
    if (
      fixture.name === 'next-minimal' &&
      ['16.2.0', '16.4.6', '16.5.0', '16.5.1', '16.5.2', '16.5.3'].includes(version)
    ) {
      await run(process.execPath, ['check-browser-polyfills.mjs'], app);
    }
    return { fixture: fixture.name, version, problems: await checkOutput(fixture, app) };
  } catch (error) {
    return { fixture: fixture.name, version, problems: explain(error) };
  } finally {
    if (keep) {
      console.log(`      kept: ${app}`);
    } else {
      await rm(work, { recursive: true, force: true });
    }
  }
}

// ─── the run ─────────────────────────────────────────────────────────────────

function argument(argv: readonly string[], name: string): string | undefined {
  const at = argv.indexOf(name);
  return at === -1 ? undefined : argv[at + 1];
}

/** What a fixture is built with is this repository's packages as they are published, from `dist`. */
async function packageIsBuilt(name: string, file: string): Promise<void> {
  try {
    await stat(file);
  } catch {
    const where = path.relative(ROOT, file);
    throw new Error(
      `next-matrix: ${where} is not there; run \`pnpm --filter ${name} build\` first`,
    );
  }
}

function describeVersions(wanted: readonly string[], resolved: readonly string[]): string {
  return wanted
    .map((one, at) => {
      const version = resolved[at];
      return version === undefined || version === one ? one : `${one} (${version})`;
    })
    .join(', ');
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const keep = argv.includes('--keep');
  const wanted = (argument(argv, '--versions') ?? 'latest,canary')
    .split(',')
    .map((one) => one.trim());
  const only = argument(argv, '--fixture');
  const fixtures = selectFixtures(FIXTURE_LIST, only);
  const versions = await Promise.all(wanted.map((one) => resolveVersion(one)));
  checkFixtureVersions(fixtures, versions);
  await packageIsBuilt('@stayingupwind/adapter', ADAPTER);
  if (fixtures.some((fixture) => fixture.name === 'next-websocket')) {
    await packageIsBuilt('@stayingupwind/sdk', SDK);
  }
  console.log(
    `next-matrix: ${String(fixtures.length)} fixture(s) × ${String(versions.length)} version(s)`,
  );
  console.log(`  fixtures: ${fixtures.map((one) => one.name).join(', ')}`);
  console.log(`  versions: ${describeVersions(wanted, versions)}\n`);

  const outcomes: Outcome[] = [];
  for (const version of versions) {
    for (const fixture of fixtures) {
      process.stdout.write(`  building ${fixture.name} with next@${version} … `);
      const outcome = await build(fixture, version, keep);
      outcomes.push(outcome);
      console.log(outcome.problems.length === 0 ? '✓' : '✗');
      for (const problem of outcome.problems) {
        console.log(`      ${problem}`);
      }
    }
  }

  const failed = outcomes.filter((one) => one.problems.length > 0);
  if (failed.length > 0) {
    const names = failed.map((one) => `${one.fixture}@${one.version}`).join(', ');
    console.error(
      `\n${String(failed.length)} of ${String(outcomes.length)} build(s) did not hold: ${names}`,
    );
    process.exitCode = 1;
    return;
  }
  console.log(`\n${String(outcomes.length)} build(s) held`);
}

await main();
