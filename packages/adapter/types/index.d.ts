/**
 * The declarations of `@stayingupwind/adapter`'s main entry, as a published copy reads them.
 *
 * Standalone, like `project-config.d.ts`: the sources build on `@stayingupwind/core`, which is
 * bundled into the JavaScript and published as TypeScript, so declarations emitted from them would
 * make every project that installs this package compile core's sources. What is here is the shape
 * of each export and nothing it is built from; `test/published-types.ts` and
 * `test/published-types-names.test.ts` hold it to the sources, so the two cannot drift apart.
 * `https://upwind.surf/docs/reference/adapter` describes every option.
 */

import type { NextAdapter } from 'next';

/** The execution environment selected while the deployment is built. */
export type RuntimeTarget = 'cloudflare' | 'node';

type ModifyConfig = NonNullable<NextAdapter['modifyConfig']>;
type Config = Parameters<ModifyConfig>[0];
type FixedPath = 'distDir' | 'distDirRoot' | 'basePath' | 'adapterPath';
type NextConfig = Omit<Config, FixedPath> & Readonly<Pick<Config, FixedPath>>;

export interface UpwindPluginContext {
  readonly phase: Parameters<ModifyConfig>[1]['phase'];
  readonly nextVersion: string;
  /** Next.js 16.2 dev uses an absolute UPWIND_PROJECT_DIR from the launcher or falls back to cwd. */
  readonly projectDir: string;
  readonly target: RuntimeTarget;
}

/** Runs when Next.js loads the config. Each hook edits the same object in registration order. */
export interface UpwindPlugin {
  name: string;
  modifyConfig?: (config: NextConfig, context: UpwindPluginContext) => void | Promise<void>;
}

/** The directory under the project that a build writes its bundle into. */
export declare const OUT_DIR_NAME: '.arkor';
/** The name of the bundle's manifest inside `OUT_DIR_NAME`. */
export declare const BUNDLE_FILE: 'bundle.json';

/** What `upwind.config.ts`, `upwind.jsonc` and `upwind.json` are written in; use `satisfies`. */
export interface UpwindConfig {
  /** Run in order after the adapter's plugins, before Next.js compiles the production build. */
  plugins?: readonly UpwindPlugin[] | undefined;
  crons?: { path: string; schedule: string }[] | undefined;
  rootRewriteHint?: string | undefined;
  documentRewriteHint?: { fromPrefix: string; toPrefix: string } | undefined;
  documentRewriteHints?: { fromPrefix: string; toPrefix: string }[] | undefined;
  functions?:
    | {
        split?:
          | boolean
          | { maxMiB?: number | undefined; maxCodeMiB?: number | undefined }
          | undefined;
      }
    | undefined;
  deploy?: DeployConfig | undefined;
}

/** How `upwind deploy` puts a project on a Cloudflare account of its own. */
export interface DeployConfig {
  name?: string | undefined;
  workersDev?: boolean | undefined;
  hostnames?: string[] | undefined;
  keep?: number | undefined;
  storage?: Record<string, 'd1' | 'kv' | 'r2'> | undefined;
  secrets?: string[] | undefined;
  images?: boolean | undefined;
  checks?: (string | { path: string; expect: number[] })[] | undefined;
  cspNonce?:
    | { mode?: 'enforce' | 'report-only' | undefined; strictDynamic?: boolean | undefined }
    | undefined;
  logs?: boolean | undefined;
  bindings?: Record<string, ResourceBinding> | undefined;
}

/** A resource already on the account that every Function is bound to; a deploy never changes it. */
type ResourceBinding =
  | { type: 'kv'; id: string }
  | { type: 'r2'; bucket: string; jurisdiction?: string | undefined }
  | { type: 'd1'; id: string }
  | { type: 'hyperdrive'; id: string }
  | { type: 'service'; service: string; entrypoint?: string | undefined }
  // eslint-disable-next-line unicorn/no-keyword-prefix -- Cloudflare's and Wrangler's own name for it.
  | { type: 'durable-object'; className: string; scriptName: string }
  | { type: 'secrets-store-secret'; storeId: string; secretName: string }
  | { type: 'images' };

/** Read the project's configuration, or the empty one when it wrote none. */
export declare function readProjectConfig(
  projectDir: string,
  hostConfigFiles?: readonly string[],
): Promise<ProjectConfig>;

interface ProjectConfig {
  /** The file the configuration came from, relative to the project directory. */
  readonly file: string | undefined;
  readonly plugins?: readonly UpwindPlugin[] | undefined;
  readonly crons: readonly { path: string; schedule: string }[];
  /** How many cron jobs a `vercel.json` declares that are not read, where `file` names no `crons`. */
  readonly cronsNotRead?: number | undefined;
  readonly rootRewriteHint?: string | undefined;
  readonly documentRewriteHint?: { fromPrefix: string; toPrefix: string } | undefined;
  readonly documentRewriteHints?: { fromPrefix: string; toPrefix: string }[] | undefined;
  readonly split?:
    | boolean
    | { readonly maxMiB?: number | undefined; readonly maxCodeMiB?: number | undefined }
    | undefined;
  readonly deploy?: DeployConfig | undefined;
}

/** A host registration; `module` is relative to the project directory. */
interface DurableObjectDeclaration {
  name: string;
  module: string;
  // eslint-disable-next-line unicorn/no-keyword-prefix -- The registration's public field name.
  className: string;
  definitionRevision?: number | undefined;
  container?:
    | {
        image: { dockerfile: string; buildContext?: string | undefined } | { reference: string };
        instanceType: 'lite' | 'basic' | 'standard-1' | 'standard-2' | 'standard-3' | 'standard-4';
        maxInstances: number;
      }
    | undefined;
}

type CloudflareWorkflowDeclaration = Omit<DurableObjectDeclaration, 'container'>;

/** Inclusive sizes of completed page bodies the host elects to keep outside the Function. */
interface UnshippedPrerenderBodies {
  readonly minBytes: number;
  readonly maxBytes: number;
  readonly when?: 'always' | 'over-limit' | undefined;
  readonly limitBytes?: number | undefined;
}

/** No maps, the maps whole, or a Function's kept to the files the project wrote. */
type SourceMapsOption = boolean | 'project' | undefined;

/** What a host that runs an application as several app Functions configures the split with. */
interface SplitOptions {
  readonly maxMiB: number;
  readonly maxCodeMiB: number;
  /** Who is split past the budgets: all, those that ask, or beside those only what fits no Worker. */
  readonly projects?: 'all' | 'opted-in' | 'over-limit' | undefined;
  /** The most the host takes a Function at, in bytes, where that is less than the platform does. */
  readonly limitBytes?: number | undefined;
}

/** What a host configures the adapter with; a build given none produces a bundle with no cache. */
export interface AdapterOptions {
  readonly target?: RuntimeTarget | undefined;
  /** Run in order before Upwind applies its own settings and checks. */
  readonly plugins?: readonly UpwindPlugin[] | undefined;
  readonly durableObjects?: readonly DurableObjectDeclaration[] | undefined;
  readonly cloudflareWorkflows?: readonly CloudflareWorkflowDeclaration[] | undefined;
  /** The module the runtime's cache reads and writes through, as an absolute path. */
  readonly cacheHostModule?: string | undefined;
  readonly unshippedOutputs?: 'none' | 'prefetch-segments' | undefined;
  readonly unshippedPrerenderBodies?: UnshippedPrerenderBodies | undefined;
  readonly hostConfigFiles?: readonly string[] | undefined;
  /** Absolute paths of modules whose instrumentation hooks run beside the project's. */
  readonly instrumentationModules?: readonly string[] | undefined;
  /** Absolute paths of Edge-safe modules composed with Next.js's own Edge-compiled hook. */
  readonly edgeInstrumentationModules?: readonly string[] | undefined;
  /** Absolute paths of modules evaluated in every class Worker before the class module. */
  // eslint-disable-next-line unicorn/no-keyword-prefix -- The option's public name.
  readonly classInstrumentationModules?: readonly string[] | undefined;
  /** A module of the host's own, as source, run in the browser before React hydrates. */
  readonly clientInstrumentationSource?: string | undefined;
  /** The module a deployment's Workflow SDK keeps its runs in, as an absolute path. */
  readonly workflowWorldModule?: string | undefined;
  readonly sourceMaps?: SourceMapsOption;
  readonly functions?:
    | {
        readonly splitRouting?: boolean | undefined;
        readonly split?: SplitOptions | undefined;
        /** Whether the host runs a Function that loads a native addon in a Node Container; it does unless this is `false`. */
        readonly nodeContainers?: boolean | undefined;
      }
    | undefined;
}

/** The adapter, as a host configures it. */
export declare function createAdapter(options?: AdapterOptions): NextAdapter;

/** The adapter with no host options of its own, configured from the environment. */
declare const adapter: NextAdapter;
export default adapter;

interface DependencyInput {
  readonly file: string;
  readonly bytes: number;
}

/** What a build of class code collected while it ran. */
interface BundleTrace {
  readonly inputs: readonly DependencyInput[];
  readonly externals: readonly string[];
  readonly unresolved?: readonly string[];
  readonly atStart?: readonly string[];
  readonly importers?: Map<string, Set<string>>;
  readonly patches: readonly {
    readonly patch: string;
    readonly file: string;
    readonly result: {
      readonly contents: string;
      readonly edits: number;
      readonly notes: readonly string[];
    };
  }[];
  readonly stubs: readonly string[];
  readonly wasmModules: readonly string[];
  readonly compiledWasmModules?: readonly { readonly file: string; readonly module: string }[];
  readonly dynamicLoads: readonly {
    readonly file: string;
    readonly line: number;
    readonly text: string;
    readonly guarded: boolean;
  }[];
  readonly forbidden: ReadonlyMap<string, readonly string[]>;
}

export interface BundledDurableObject {
  readonly declaration: DurableObjectDeclaration;
  readonly source: string;
  /** Absolute dependency paths, for a local server's restart watch. */
  readonly inputs: readonly string[];
  readonly wasmModules: readonly { readonly name: string; readonly bytes: Uint8Array }[];
  readonly trace: BundleTrace;
  readonly map?: { readonly path: string; readonly source: string };
}

export type BundledCloudflareWorkflow = Omit<BundledDurableObject, 'declaration'> & {
  readonly declaration: CloudflareWorkflowDeclaration;
};

/** How the bundling helpers are asked to build. */
interface BundleOptions {
  readonly outDir?: string;
  readonly sourceMaps?: SourceMapsOption;
  readonly mode?: 'development' | 'production';
  /** Called before reading each source dependency, for local restart detection. */
  readonly onSourceFile?: (file: string) => void;
  readonly hostModules?: readonly string[] | undefined;
}

/** Build class code alone; no Next.js runtime or host cache code is included. */
export declare function bundleDurableObjects(
  projectDir: string,
  declarations: readonly DurableObjectDeclaration[],
  options?: BundleOptions,
): Promise<BundledDurableObject[]>;

/** Build Cloudflare Workflow classes alone; no application router or cache runtime is included. */
export declare function bundleCloudflareWorkflows(
  projectDir: string,
  declarations: readonly CloudflareWorkflowDeclaration[],
  options?: BundleOptions,
): Promise<BundledCloudflareWorkflow[]>;

interface BlobRef {
  sha256: string;
  byteLength: number;
  contentType: string;
}

/** The content-addressed files a build writes under `OUT_DIR_NAME`. */
interface BlobStore {
  init(): Promise<void>;
  put(bytes: Uint8Array, contentType: string): Promise<BlobRef>;
  putText(text: string, contentType: string): Promise<BlobRef>;
  putFile(filePath: string, contentType: string): Promise<BlobRef>;
  prune(keep: ReadonlySet<string>): Promise<void>;
  readonly count: number;
}

interface WorkerFunctionSpec {
  runtime?: undefined;
  mainModule: string;
  modules: {
    name: string;
    type: 'esm' | 'commonjs' | 'text' | 'json' | 'wasm' | 'data';
    blob: BlobRef;
  }[];
  compatibilityDate: string;
  compatibilityFlags: (
    | 'allow_importable_env'
    | 'enable_ctx_exports'
    | 'enable_nodejs_fs_module'
    | 'enable_nodejs_http_modules'
    | 'enable_nodejs_http_server_modules'
    | 'enable_nodejs_process_v2'
    | 'enable_request_signal'
    | 'fetch_iterable_type_support'
    | 'global_fetch_strictly_public'
    | 'nodejs_als'
    | 'nodejs_compat'
    | 'nodejs_compat_populate_process_env'
    | 'request_signal_passthrough'
    | 'nodejs_compat_v2'
    | 'streams_enable_constructors'
    | 'url_standard'
  )[];
}

interface SourceMapRef {
  kind: 'function' | 'client';
  name: string;
  blob: BlobRef;
  sources?: BlobRef | undefined;
}

interface BundleDependencies {
  readonly buildOutput: readonly DependencyInput[];
  readonly packages: Readonly<Record<string, { readonly files: number; readonly bytes: number }>>;
  readonly other: readonly DependencyInput[];
  readonly externals: readonly string[];
  readonly unresolved?: readonly string[];
  readonly atStart?: readonly string[];
  readonly importedBy?: Readonly<Record<string, readonly string[]>>;
  readonly stubs: readonly string[];
  readonly patches: readonly {
    readonly patch: string;
    readonly file: string;
    readonly edits: number;
    readonly notes: readonly string[];
  }[];
  readonly dynamicRequires: readonly string[];
  readonly guardedRequires?: readonly string[];
  readonly forbidden?: Readonly<Record<string, readonly string[]>>;
  readonly wasmModules: readonly string[];
  readonly compiledWasmModules?: readonly { readonly file: string; readonly module: string }[];
}

/** What went into a Function, and what it weighs. */
interface FunctionDependencies extends BundleDependencies {
  readonly modules: readonly {
    readonly name: string;
    readonly type: string;
    readonly bytes: number;
  }[];
  readonly size: { readonly bytes: number; readonly gzipBytes: number };
  readonly edge?: BundleDependencies;
  readonly linked?: BundleDependencies;
  /** What fails in the Function if a request gets to it, which it runs without. */
  readonly warnings?: readonly DependencyWarning[];
}

/** Something Workers cannot run in a Function that runs without it, as a rule part of a package. */
interface DependencyWarning {
  readonly package?: string;
  readonly what: string;
  readonly at?: readonly string[];
  readonly entries?: readonly string[];
  readonly instead?: string;
}

/** Build content-addressed Cloudflare Workflow modules and private debugging artifacts. */
export declare function buildCloudflareWorkflowFunctions(input: {
  readonly projectDir: string;
  readonly outDir: string;
  readonly blobs?: BlobStore;
  readonly declarations: readonly CloudflareWorkflowDeclaration[];
  readonly sourceMaps?: SourceMapsOption;
  readonly distDir?: string;
  readonly hostModules?: readonly string[] | undefined;
}): Promise<{
  functions: Readonly<Record<string, WorkerFunctionSpec>>;
  sourceMaps: SourceMapRef[];
  dependencies: Readonly<Record<string, FunctionDependencies>>;
  declarations: CloudflareWorkflowDeclaration[];
}>;

// What is declared above without `export` is what the exports are made of, not part of the entry.
export {};
