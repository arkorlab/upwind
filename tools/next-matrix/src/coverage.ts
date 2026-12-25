/**
 * What a build of each fixture has to show, as data both checkers read.
 *
 * `run.ts` builds the fixtures from this and holds a real build to it. `check-patches.ts` reads the
 * same thing to hold the *declarations* to it: a patch that says it reaches `build-output` is a patch
 * no published package can show, so the only thing that can exercise it is a fixture here — and a
 * patch nobody listed would otherwise be checked by nothing at all. Pull-request CI runs that checker,
 * which is why the cross-check lives there rather than in this tool.
 *
 * The names below are the fixtures. `run.ts` builds one for each of them rather than keeping a list of
 * its own, because the two lists drifting apart would drift the wrong way quietly: a name here that
 * nothing built would leave a `build-output` patch reading as exercised by a build that never ran.
 */

/** The patch names more than one of the lists below spells, kept in one place. */
const FETCH_CACHE_WAIT_UNTIL = 'fetch-cache-wait-until';
const GRAPH_MANIFESTS = 'graph-manifests';
const LOAD_MANIFEST = 'load-manifest';
const RESOURCE_CACHE_BRIDGE = 'resource-cache-bridge';
const TURBOPACK_RUNTIME = 'turbopack-runtime';
const WEBPACK_RUNTIME = 'webpack-runtime';
/** The same runtime chunk's roots, rewritten wherever the runtime is (`patches/turbopack-root.ts`). */
const TURBOPACK_ROOT = 'turbopack-root';
/**
 * Next.js's `"use cache"` wrapper, joined within a request alone (`patches/use-cache-cross-request.ts`).
 * A build compiles it into a chunk wherever a cached function is, from 16.2 on; it finds deduplication
 * to rewrite there from 16.3, and in 16.2 is applied and leaves the chunk as it is.
 */
const USE_CACHE_CROSS_REQUEST = 'use-cache-cross-request';
/** The Workflow SDK's QuickJS engine, its WebAssembly shipped compiled (`patches/workflow-quickjs.ts`). */
const WORKFLOW_QUICKJS = 'workflow-quickjs-wasm';
/**
 * The Turbopack WebAssembly loader, in the two shapes the range holds it: a module of its own from
 * 16.3, and the Turbopack runtime itself in 16.2 (`patches/wasm-loader.ts`).
 */
const WASM_LOADER = ['wasm-loader', 'runtime-wasm-loader'] as const;
/** The file a fixture that configures the adapter itself does it in. */
const ADAPTER_FILE = 'adapter.mjs';

/** The rewrites that reach Next.js's own package, and so every build of any fixture. */
const PACKAGE_PATCHES = [
  'cache-signal-timers',
  'fast-immediates',
  FETCH_CACHE_WAIT_UNTIL,
  GRAPH_MANIFESTS,
  'hanging-input-abort',
  'instrumentation',
  'instrumentation-registration',
  LOAD_MANIFEST,
  'resume-cache-limit',
  'task-timers',
] as const;

/**
 * A patch a build has to apply, or — where Next.js has shipped one thing in two shapes across the
 * supported range — the patches of which exactly one must fire. The Turbopack WebAssembly loader is
 * the case in point: a module of its own from 16.3, the Turbopack runtime itself in 16.2, and which
 * of the two a build reaches is the version's business rather than the fixture's. Naming both is
 * what lets one coverage record hold for the whole range; requiring exactly one is what keeps it
 * from quietly passing when a marker starts claiming what is not its shape.
 */
export type Expected = string | readonly string[];

export interface FixtureCoverage {
  readonly bundler?: 'webpack';
  /** A variant may copy another fixture before removing its project instrumentation hook. */
  readonly sourceFixture?: string;
  readonly removeOwnInstrumentation?: boolean;
  /** Replace proxy.go in a copied fixture to exercise an alternate static matcher declaration. */
  readonly goProxyFile?: string;
  /** A fixture may configure the built adapter with its own generic host hooks. */
  readonly adapterFile?: string;
  /** What a variant installs other than its fixture's `package.json` asks for, by package. */
  readonly dependencies?: Readonly<Record<string, string>>;
  /** A dedicated proof: opt in with `--fixture` and use one of these resolved Next.js versions. */
  readonly proofVersions?: readonly string[];
  /** The physical output in dependency records; omitted for the usual `.next/`. */
  readonly buildDirectory?: string;
  /** Every patch a build of this fixture has to apply, in one Function or the other. */
  readonly expected: readonly Expected[];
  /**
   * Of those, the patches that have to rewrite something this build *wrote*.
   *
   * Which they are is a fact about the fixture and not about the patches: `hanging-input-abort`
   * reaches a chunk in `next-minimal`, where Turbopack copied the module it rewrites into one, and
   * reaches only Next.js's own file in `next-edge`, where it did not. Each list was read off a real
   * build rather than reasoned about.
   */
  readonly chunks: readonly Expected[];
}

/** Every patch a coverage entry names, groups flattened. */
export function namesIn(expected: readonly Expected[]): string[] {
  return expected.flatMap((one) => (typeof one === 'string' ? [one] : [...one]));
}

const NEXT_GO_RC5 = '16.5.0-rc.5';
const GO_ROUTE_PATCHES = [LOAD_MANIFEST, TURBOPACK_RUNTIME, TURBOPACK_ROOT] as const;
const WORKFLOW_RUN = {
  adapterFile: ADAPTER_FILE,
  expected: [TURBOPACK_RUNTIME, TURBOPACK_ROOT, WORKFLOW_QUICKJS],
  chunks: [TURBOPACK_RUNTIME, TURBOPACK_ROOT, WORKFLOW_QUICKJS],
} as const satisfies FixtureCoverage;

export const FIXTURE_COVERAGE = {
  'next-webpack': {
    bundler: 'webpack',
    expected: [WEBPACK_RUNTIME],
    chunks: [WEBPACK_RUNTIME],
  },
  'next-go-proxy': {
    adapterFile: ADAPTER_FILE,
    proofVersions: ['16.5.0-rc.6', '16.5.0', '16.5.1', '16.5.2', '16.5.3'],
    expected: GO_ROUTE_PATCHES,
    chunks: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
  },
  'next-go-proxy-path': {
    adapterFile: ADAPTER_FILE,
    proofVersions: [NEXT_GO_RC5, '16.5.0', '16.5.1', '16.5.2', '16.5.3'],
    sourceFixture: 'next-go-proxy',
    goProxyFile: 'proxy-path.go.fixture',
    expected: GO_ROUTE_PATCHES,
    chunks: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
  },
  'next-go-routes-single': {
    sourceFixture: 'next-go-routes',
    proofVersions: [NEXT_GO_RC5, '16.5.0', '16.5.1', '16.5.2', '16.5.3'],
    expected: GO_ROUTE_PATCHES,
    chunks: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
  },
  'next-go-routes': {
    adapterFile: ADAPTER_FILE,
    proofVersions: [NEXT_GO_RC5, '16.5.0', '16.5.1', '16.5.2', '16.5.3'],
    expected: GO_ROUTE_PATCHES,
    chunks: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
  },
  'next-rust-routes': {
    adapterFile: ADAPTER_FILE,
    proofVersions: ['16.5.0', '16.5.1', '16.5.2', '16.5.3'],
    expected: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
    chunks: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
  },
  'next-rust-routes-single': {
    sourceFixture: 'next-rust-routes',
    proofVersions: ['16.5.0', '16.5.1', '16.5.2', '16.5.3'],
    expected: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
    chunks: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
  },
  'next-rust-routes-webpack': {
    sourceFixture: 'next-rust-routes',
    adapterFile: ADAPTER_FILE,
    bundler: 'webpack',
    proofVersions: ['16.5.0', '16.5.1', '16.5.2', '16.5.3'],
    expected: [WEBPACK_RUNTIME],
    chunks: [WEBPACK_RUNTIME],
  },
  'next-websocket': {
    expected: [TURBOPACK_RUNTIME, TURBOPACK_ROOT, 'websocket-response'],
    chunks: [TURBOPACK_RUNTIME, TURBOPACK_ROOT, 'websocket-response'],
  },
  'next-edge-instrumentation-baseline': {
    sourceFixture: 'next-edge-instrumentation',
    adapterFile: 'adapter-node.mjs',
    expected: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
    chunks: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
  },
  'next-edge-instrumentation': {
    adapterFile: ADAPTER_FILE,
    expected: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
    chunks: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
  },
  'next-edge-instrumentation-no-own': {
    sourceFixture: 'next-edge-instrumentation',
    removeOwnInstrumentation: true,
    adapterFile: ADAPTER_FILE,
    expected: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
    chunks: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
  },
  // A real HTTP request through the bundled route and client-reference manifest, from an output
  // beside the project. Unlike the other fixtures, this also exercises the Function in workerd.
  'next-external-output': {
    buildDirectory: '../.next/',
    expected: [TURBOPACK_RUNTIME, TURBOPACK_ROOT, 'external-pages-api-dist'],
    chunks: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
  },
  'next-large-prerender-bodies': {
    proofVersions: ['16.4.5'],
    adapterFile: ADAPTER_FILE,
    expected: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
    chunks: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
  },
  'next-twoslash': {
    proofVersions: ['16.4.5'],
    expected: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
    chunks: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
  },
  // Every patch an application reaches without the Workflow SDK: this fixture exists to be the one
  // build that reaches all of them. The SDK's own patch is `next-workflow`'s, below.
  'next-minimal': {
    expected: [
      ...PACKAGE_PATCHES,
      RESOURCE_CACHE_BRIDGE,
      TURBOPACK_RUNTIME,
      TURBOPACK_ROOT,
      USE_CACHE_CROSS_REQUEST,
      WASM_LOADER,
      'vercel-og',
      'vercel-og-font',
      'vercel-og-image-response',
    ],
    chunks: [
      RESOURCE_CACHE_BRIDGE,
      FETCH_CACHE_WAIT_UNTIL,
      GRAPH_MANIFESTS,
      'hanging-input-abort',
      TURBOPACK_RUNTIME,
      TURBOPACK_ROOT,
      USE_CACHE_CROSS_REQUEST,
      'vercel-og',
      WASM_LOADER,
    ],
  },
  // No WebAssembly loader: on the edge runtime it travels as `wasmAssets` under Turbopack's own
  // global and never reaches the Node.js loader either shape of that patch rewrites. No `vercel-og` either — nothing
  // here renders an image. And `hanging-input-abort` reaches no chunk: this build put the module it
  // rewrites in none of its own.
  'next-edge': {
    expected: [...PACKAGE_PATCHES, TURBOPACK_RUNTIME, TURBOPACK_ROOT],
    chunks: [FETCH_CACHE_WAIT_UNTIL, GRAPH_MANIFESTS, TURBOPACK_RUNTIME, TURBOPACK_ROOT],
  },
  // The Workflow SDK, whose engine embeds its WebAssembly in a chunk of the flow route's: the one
  // patch here that `next-minimal` cannot reach, and it fires in the workflow Function alone.
  // `next-workflow-run`, below, has the releases that name its files in that chunk instead.
  'next-workflow': {
    expected: [...PACKAGE_PATCHES, TURBOPACK_RUNTIME, TURBOPACK_ROOT, WORKFLOW_QUICKJS],
    chunks: [
      FETCH_CACHE_WAIT_UNTIL,
      GRAPH_MANIFESTS,
      TURBOPACK_RUNTIME,
      TURBOPACK_ROOT,
      WORKFLOW_QUICKJS,
    ],
  },
  // A release of the SDK that names the files of its engine, and a run on it in workerd, from its
  // start through a sleep and a hook to its end: whether the engine loads is what only a run says.
  'next-workflow-run': WORKFLOW_RUN,
  // The same with whatever release npm has as `latest`: the SDK has moved its engine once in a
  // minor release, and every run on a release that does so again would fail.
  'next-workflow-run-latest': {
    ...WORKFLOW_RUN,
    sourceFixture: 'next-workflow-run',
    dependencies: { workflow: 'latest' },
  },
  // Two requests for one `"use cache"` entry in one isolate, the second while the first reads it,
  // against a cache host of the fixture's own: the Function is run in workerd, not only built.
  'next-use-cache-concurrency': {
    adapterFile: ADAPTER_FILE,
    expected: [TURBOPACK_RUNTIME, TURBOPACK_ROOT, USE_CACHE_CROSS_REQUEST],
    chunks: [TURBOPACK_RUNTIME, TURBOPACK_ROOT, USE_CACHE_CROSS_REQUEST],
  },
  // Prerenders of parameters the build never saw, done by the Function in workerd: what the patches
  // that keep a prerender's tasks in order are for, and what no reading of a bundle shows.
  'next-prerender-on-demand': {
    expected: [TURBOPACK_RUNTIME, TURBOPACK_ROOT, 'fast-immediates', 'task-timers'],
    chunks: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
  },
  // One application under each setting that moves the path a page is found by, its deployments'
  // answers held to `next start`'s (`parity.ts`).
  'next-parity': {
    expected: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
    chunks: [TURBOPACK_RUNTIME, TURBOPACK_ROOT],
  },
} as const satisfies Readonly<Record<string, FixtureCoverage>>;

/**
 * The fixtures there are, as a type: what `run.ts` has to say `holds` for, and nothing else. `satisfies`
 * above is what keeps both — the shape is checked as an annotation would check it, and the names stay the
 * literals they are written as, so one added here without a `holds` is a type error rather than a fixture
 * that builds nothing.
 */
export type FixtureName = keyof typeof FIXTURE_COVERAGE;
