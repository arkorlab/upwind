import { isBuiltin } from 'node:module';
import path from 'node:path';

import type { FunctionModule } from '@stayingupwind/core/bundle';

import { isBlobModule } from './blobs.ts';
import type { DynamicLoad } from './dynamic-loads.ts';
import { FORBIDDEN_IN_APP } from './forbidden-code.ts';
import type { AppliedPatch } from './patches/index.ts';

/**
 * What went into a Function, and what was done to it: written to `.arkor/dependencies.json` so
 * that a change in the bundle's makeup — a package newly pulled in, a Next.js file the patches
 * no longer find, a `require` the bundler could not follow — is visible in a diff and not only
 * in a failing Function. The same record is what the audit reads: a Function that would fail to
 * start or to serve fails the build here instead.
 */

export interface DependencyInput {
  readonly file: string;
  readonly bytes: number;
}

/**
 * A compiled module of the Function's, and the `file` it came from: the `.wasm` that it is
 * (`object-wasm.ts`, `wasm.ts`), or the code it was taken out of (`embedded-wasm.ts`).
 */
export interface CompiledWasmModule {
  readonly file: string;
  readonly module: string;
}

/** A module as the record takes it: by id, with the bytes it puts in the bundle. */
export function bundled(
  file: string,
  module: { readonly renderedLength: number },
): DependencyInput {
  return { file, bytes: module.renderedLength };
}

/** What a bundle's trace says of the compiled modules it reads (`CompiledWasmModule`): none, unless any. */
export function compiledIn(
  modules: readonly CompiledWasmModule[],
): Pick<BundleTrace, 'compiledWasmModules'> {
  return modules.length === 0 ? {} : { compiledWasmModules: modules };
}

/** What one of a Function's bundles is made of; a Function has one for its code and one for its edge code. */
export interface BundleDependencies {
  /** Files bundled from the build output (`.next/…`), with the bytes each puts in the bundle. */
  readonly buildOutput: readonly DependencyInput[];
  /** Files bundled from `node_modules`, by package, with the bytes each puts in the bundle. */
  readonly packages: Readonly<Record<string, { readonly files: number; readonly bytes: number }>>;
  /** Files bundled from anywhere else (the generated entry, the stubs). */
  readonly other: readonly DependencyInput[];
  /** Specifiers left for the Function's own resolver: Node built-ins. */
  readonly externals: readonly string[];
  /**
   * Specifiers no module was found for, in a bundle of packages the runtime imports lazily
   * (`linked-externals.ts`): an import that fails in the Function as it would under Node.js, when it
   * runs. Recorded, not refused.
   */
  readonly unresolved?: readonly string[];
  /** Specifiers resolved to an empty module. */
  readonly stubs: readonly string[];
  /** The rewrites applied, and to which files. */
  readonly patches: readonly {
    readonly patch: string;
    readonly file: string;
    readonly edits: number;
    readonly notes: readonly string[];
  }[];
  /**
   * The uses of the loader the bundler could not follow — a `require` or `import()` of anything
   * but one module's name, a method of the loader called or kept (`resolve`, `call`, `bind`),
   * the loader kept for a call the record cannot see, a module object's own loader
   * (`module.require`): each one fails at run time. Named by file, the line in the module as
   * Rolldown rendered it, and the call or the statement.
   */
  readonly dynamicRequires: readonly string[];
  /**
   * Of those, the loads whose failure the code handles itself: a call that loads, in the block of a
   * `try` whose `catch` has no `throw` of its own, with nothing between them that runs later
   * (`dynamic-loads.ts`). Recorded, not refused — in the Function such a load fails into that
   * `catch`, as it does under Node.js when the module is not installed. One entry per load, as in
   * `dynamicRequires`; absent where there are none.
   */
  readonly guardedRequires?: readonly string[];
  /**
   * The patterns of `FORBIDDEN_IN_APP` a module's code matches (`forbiddenInChunks`), which refuse the
   * Function; absent where there are none.
   */
  readonly forbidden?: readonly string[];
  /**
   * The `.wasm` this bundle imported as WebAssembly, each with the global the Function publishes it
   * under. Only what the bundler resolved itself; what Turbopack's own loader asks for is in
   * `patches` instead, as the `wasm-loader` patch's table.
   */
  readonly wasmModules: readonly string[];
  /** The compiled modules read without a global: imported by name, or taken out of a package's code. */
  readonly compiledWasmModules?: readonly CompiledWasmModule[];
}

export interface FunctionDependencies<
  Size extends FunctionWeight = FunctionSize,
> extends BundleDependencies {
  /** The Function's modules, by name, with their type and byte length. */
  readonly modules: readonly {
    readonly name: string;
    readonly type: string;
    readonly bytes: number;
  }[];
  /** What the Function weighs, as Cloudflare measures it. */
  readonly size: Size;
  /** The same record for the Function's edge bundle, when the build put entrypoints on it. */
  readonly edge?: BundleDependencies;
  /**
   * The same record for the packages the build leaves to the runtime as ES modules, which the
   * Function carries as modules of their own (`linked-externals.ts`), when the chunks import any.
   */
  readonly linked?: BundleDependencies;
}

export interface FunctionSize {
  /** Uncompressed, which is what `MAX_FUNCTION_BYTES` measures — Cloudflare's only limit left. */
  readonly bytes: number;
  /**
   * Gzipped, and enforced nowhere: the compressed limit this used to be measured against is one
   * Cloudflare removed, as `MAX_FUNCTION_BYTES` says. Still worth reading — it is what the upload
   * spends — and worth refusing a build for no longer.
   */
  readonly gzipBytes: number;
}

/**
 * A Function's size before it is known to be uploaded (`deferSizeAudit`): what every limit is asked
 * of. What it compresses to is asked by none, and left out until the layout is chosen.
 */
export type FunctionWeight = Partial<FunctionSize> & Pick<FunctionSize, 'bytes'>;

/** What `bundleApp` collects while it runs, for `functionDependencies` to record afterwards. */
export interface BundleTrace {
  /** Every module bundled — a file by absolute path, a stub by its id — with its bytes in the output. */
  readonly inputs: readonly DependencyInput[];
  /** Specifiers the bundler left for the Function's own resolver. */
  readonly externals: readonly string[];
  /** Specifiers the bundler found nothing for, where that is not a failure (`unresolved`). */
  readonly unresolved?: readonly string[];
  readonly patches: readonly AppliedPatch[];
  readonly stubs: readonly string[];
  /** `.wasm` the bundler resolved to the Function's own module, as `<file> -> <global>`. */
  readonly wasmModules: readonly string[];
  readonly compiledWasmModules?: readonly CompiledWasmModule[];
  /** `require` and `import()` calls the bundler could not follow, where each module makes them. */
  readonly dynamicLoads: readonly DynamicLoad[];
  /** The patterns a Worker's Function may not match, matched by the code of a module bundled. */
  readonly forbidden: readonly string[];
}

const NODE_MODULES = `${path.sep}node_modules${path.sep}`;

/**
 * The package a `node_modules` path belongs to: the innermost `node_modules/<name>`, which in pnpm's
 * store (`node_modules/.pnpm/<name>@<version>/node_modules/<name>/…`) is the package's own as well.
 */
export function packageOf(file: string): string | undefined {
  const at = file.lastIndexOf(NODE_MODULES);
  if (at === -1) {
    return undefined;
  }
  const inside = file.slice(at + NODE_MODULES.length).split(path.sep);
  const [head, second] = inside;
  if (head === undefined) {
    return undefined;
  }
  return second !== undefined && head.startsWith('@') ? `${head}/${second}` : head;
}

/**
 * A file as the record names it: from the project for its own, from the package for a
 * dependency's; a module that is not a file (a stub) by its id.
 */
function displayPath(projectDir: string, file: string): string {
  if (!path.isAbsolute(file)) {
    // A bundler's own module is marked with a leading NUL, the convention for a virtual one.
    return file.replace(/^\0/u, '');
  }
  const at = file.lastIndexOf(NODE_MODULES);
  const inside = at === -1 ? undefined : file.slice(at + NODE_MODULES.length);
  return (inside ?? path.relative(projectDir, file)).split(path.sep).join('/');
}

/** The Function as it will be uploaded: the modules it carries, and what they weigh together. */
export interface FunctionUpload<Size extends FunctionWeight = FunctionWeight> {
  readonly modules: readonly FunctionModule[];
  readonly size: Size;
}

/** What of a Function's record says what its code is made of, as far as it was kept. */
export type CodeContents = Partial<
  Pick<FunctionDependencies, 'buildOutput' | 'packages' | 'other' | 'edge' | 'linked'>
>;

export function functionDependencies<Size extends FunctionWeight>(
  projectDir: string,
  distDir: string,
  trace: BundleTrace,
  upload: FunctionUpload<Size>,
): FunctionDependencies<Size> {
  return {
    ...bundleDependencies(projectDir, distDir, trace),
    modules: upload.modules.map((module) => moduleRecord(module)),
    size: upload.size,
  };
}

const KIB = 1024;
const MIB = KIB * KIB;
const RAW_LIMIT_MIB = 64;
/**
 * Cloudflare's per-Function limit: 64 MiB, uncompressed, on every plan.
 *
 * It used to be a compressed one as well — 3 MB free, 10 MB paid — and Cloudflare removed that on
 * 2026-09-04: "Cloudflare now only checks the uncompressed size of your bundle, which is 64 MiB
 * across all plans", and the gzipped figure is "shown for reference but is no longer a limit".
 * Wrangler still prints it, and so does the record this module writes, for the same reason: it is
 * worth knowing and it decides nothing.
 *
 * A Function held to a limit its platform has dropped is one this adapter refuses to build for no
 * reason anybody can act on, which is what the compressed check had become.
 */
export const MAX_FUNCTION_BYTES = RAW_LIMIT_MIB * MIB;
const MIB_DIGITS = 1;
/** Enough to show where the room went without printing the whole record. */
const HEAVIEST = 5;
const LARGE_APPS_DOC = 'https://upwind.surf/docs/develop/large-apps';

function mib(bytes: number): string {
  return `${(bytes / MIB).toFixed(MIB_DIGITS)} MiB`;
}

/** Something a Function is made of, by its name, and what it weighs. */
interface Part {
  readonly name: string;
  readonly bytes: number;
}

/** The heaviest few of `parts`, each with what it weighs. */
function heaviest(parts: readonly Part[]): string {
  return parts
    .toSorted((left, right) => right.bytes - left.bytes)
    .slice(0, HEAVIEST)
    .map(({ name, bytes }) => `${name} (${mib(bytes)})`)
    .join(', ');
}

/**
 * The modules of one kind, where they weigh more together than any module by itself: the files of one
 * name, or the pages and public files, which are named by their digests (`blobModuleName`). Each is
 * too small to be named among the heaviest: 200 routes that may render 800 client components between
 * them carried 98 MiB of `page_client-reference-manifest.json`, and 700 files of 100 KiB in `public/`
 * are more than a Function holds.
 */
function heaviestKind(modules: readonly Part[]): string[] {
  const kinds = new Map<string, { count: number; bytes: number }>();
  for (const { name, bytes } of modules) {
    const kind = isBlobModule(name)
      ? 'prerendered pages and small files of public/'
      : `named ${path.posix.basename(name)}`;
    const { count, bytes: before } = kinds.get(kind) ?? { count: 0, bytes: 0 };
    kinds.set(kind, { count: count + 1, bytes: before + bytes });
  }
  const [first] = [...kinds].toSorted(([, left], [, right]) => right.bytes - left.bytes);
  if (first === undefined || first[1].count === 1) return [];
  const [kind, { count, bytes }] = first;
  return [`${String(count)} of them are ${kind}, ${mib(bytes)} together`];
}

/** What each file and package came to in a Function's code, over all of its bundles. */
function codeParts({ edge, linked, ...app }: CodeContents): Part[] {
  const parts = new Map<string, number>();
  const add = (name: string, bytes: number): void => {
    parts.set(name, (parts.get(name) ?? 0) + bytes);
  };
  for (const { buildOutput = [], packages = {}, other = [] } of [app, edge ?? {}, linked ?? {}]) {
    for (const { file, bytes } of buildOutput) add(file, bytes);
    for (const { file, bytes } of other) add(file, bytes);
    for (const [name, { bytes }] of Object.entries(packages)) add(name, bytes);
  }
  return [...parts].map(([name, bytes]) => ({ name, bytes }));
}

/**
 * Whether a Function is over the limit, said as the message will say it; `undefined` when under.
 * Also what a build that may still leave its large page bodies out asks of the Functions it weighed
 * (`withinTheLimit`), so that it lays them out again exactly where this audit would refuse them, or
 * where a host that takes less (`limitBytes`) would.
 */
export function overLimit(
  size: FunctionWeight,
  limitBytes = MAX_FUNCTION_BYTES,
): string | undefined {
  if (size.bytes > limitBytes) {
    return `${mib(size.bytes)}, over the ${mib(limitBytes)} limit`;
  }
  return undefined;
}

/** What one bundle of a Function is made of; `edge` in the record is this, for `edge.cjs`. */
export function bundleDependencies(
  projectDir: string,
  distDir: string,
  trace: BundleTrace,
): BundleDependencies {
  const buildOutput: DependencyInput[] = [];
  const packages: Record<string, { files: number; bytes: number }> = {};
  const other: DependencyInput[] = [];
  for (const { file, bytes } of trace.inputs) {
    if (file.startsWith(`${distDir}${path.sep}`)) {
      buildOutput.push({ file: displayPath(projectDir, file), bytes });
      continue;
    }
    const pkg = packageOf(file);
    if (pkg === undefined) {
      other.push({ file: displayPath(projectDir, file), bytes });
      continue;
    }
    const entry = packages[pkg] ?? { files: 0, bytes: 0 };
    packages[pkg] = { files: entry.files + 1, bytes: entry.bytes + bytes };
  }
  const guarded = trace.dynamicLoads
    .filter((load) => load.guarded)
    .map((load) => describeLoad(projectDir, load));
  return {
    buildOutput: buildOutput.toSorted((a, b) => a.file.localeCompare(b.file)),
    packages: Object.fromEntries(
      Object.entries(packages).toSorted(([a], [b]) => a.localeCompare(b)),
    ),
    other: other.toSorted((a, b) => a.file.localeCompare(b.file)),
    externals: [...new Set(trace.externals)].toSorted((a, b) => a.localeCompare(b)),
    ...(trace.unresolved !== undefined && {
      unresolved: [...new Set(trace.unresolved)].toSorted((a, b) => a.localeCompare(b)),
    }),
    stubs: [...new Set(trace.stubs)].toSorted((a, b) => a.localeCompare(b)),
    patches: trace.patches.map((applied) => {
      return {
        patch: applied.patch,
        file: displayPath(projectDir, applied.file),
        edits: applied.result.edits,
        notes: applied.result.notes,
      };
    }),
    dynamicRequires: trace.dynamicLoads.map((load) => describeLoad(projectDir, load)),
    ...(guarded.length > 0 && { guardedRequires: guarded }),
    ...(trace.forbidden.length > 0 && { forbidden: trace.forbidden }),
    wasmModules: [...new Set(trace.wasmModules)]
      .map((entry) => {
        const [file, global = ''] = entry.split(' -> ', 2);
        return `${displayPath(projectDir, file ?? entry)} -> ${global}`;
      })
      .toSorted((a, b) => a.localeCompare(b)),
    ...(trace.compiledWasmModules !== undefined && {
      compiledWasmModules: trace.compiledWasmModules
        .map(({ file, module }) => ({ file: displayPath(projectDir, file), module }))
        .toSorted((a, b) => a.file.localeCompare(b.file) || a.module.localeCompare(b.module)),
    }),
  };
}

/** A load as the record names it: the file that makes it, the line, and the call. */
function describeLoad(projectDir: string, load: DynamicLoad): string {
  return `${displayPath(projectDir, load.file)}:${load.line}: ${load.text}`;
}

function moduleRecord(module: FunctionModule): { name: string; type: string; bytes: number } {
  return { name: module.name, type: module.type, bytes: module.blob.byteLength };
}

/**
 * The Node built-ins a Function may import, with or without the `node:` prefix: what the bundled
 * Next.js — and what an application bundles beside it, an error reporter say — reaches for today. Under `nodejs_compat` every built-in
 * import resolves — the ones workerd does not implement are stubs that throw when used — so
 * this is not what starts the Function but what is known to be reached only where it works, by
 * the runtime tests. A new one is a question — does workerd implement it, and is it called? —
 * asked here, at build time, rather than by a request that fails.
 */
const ALLOWED_BUILTINS: ReadonlySet<string> = new Set([
  'assert',
  // workerd provides these four natively (`src/node/` in workerd); the Workflow SDK's runtime
  // imports each of them, and the match is exact, so each subpath needs a line of its own.
  'assert/strict',
  'async_hooks',
  'buffer',
  // Imported by Sentry's Node SDK and never called from a Function: a stub in workerd.
  'child_process',
  // Imported by `rate-limiter-flexible` and `prom-client`, for the limiter and the registry an
  // application shares between the processes of a cluster: a stub in workerd.
  'cluster',
  'console',
  // workerd implements it with the real values — `O_RDONLY`, `SIGTERM` and the rest — rather than a
  // stub. Required by `graceful-fs`, so by `fs-extra` and everything built on it.
  'constants',
  'crypto',
  // Imported by OpenTelemetry's Node.js SDK, for an exporter a Function does not send through: a
  // stub in workerd.
  'dgram',
  'diagnostics_channel',
  // workerd provides it natively. Imported by OpenTelemetry's Node.js SDK.
  'dns',
  // workerd provides it natively, but for the choice of servers. Imported by `redis`.
  'dns/promises',
  // Imported by `asap`, so by `formidable` and `superagent`, for a process that has entered a
  // domain, which a Function never does; and by version 2 of `aws-sdk`: a stub in workerd.
  'domain',
  'events',
  'fs',
  'fs/promises',
  'http',
  // Imported by OpenTelemetry's Node.js SDK, for its gRPC exporter: a stub in workerd.
  'http2',
  'https',
  'inspector',
  'module',
  'net',
  'os',
  'path',
  // workerd provides both natively; the match is exact, so each subpath needs a line of its own.
  'path/posix',
  'path/win32',
  'perf_hooks',
  // workerd implements it in full, encoding and decoding both. Deprecated in Node.js and still
  // imported by `tough-cookie`, so by `request` and the HTTP clients that kept its cookie jar.
  'punycode',
  'querystring',
  // Imported by Sentry's context-lines integration, never called from a Function: a stub in workerd.
  'readline',
  // Imported by better-auth's Kysely adapter for the SQLite it can drive; not the one here.
  'sqlite',
  'stream',
  // workerd provides it natively.
  'stream/consumers',
  'stream/promises',
  'stream/web',
  'string_decoder',
  'timers',
  'timers/promises',
  'tls',
  'tty',
  'url',
  'util',
  'util/types',
  // workerd answers the heap statistics `prom-client` reads, and nothing it serializes.
  'v8',
  'worker_threads',
  'zlib',
]);

/**
 * The two native accelerators `ws` requires, each in a `try`, and does without. A webpack build that
 * makes externals of them leaves a `require` of each name in a module of its own, where nothing says
 * that the caller handles its failure (`guardedRequires`): `withWorkflow` does it to every project of
 * the Workflow SDK, whose `@vercel/functions` reaches `ws`, and so do the recipes for `ws` under
 * webpack. A name is left here only where the package is not installed, so the `require` fails in the
 * Function as it does under Node.js, and `ws` goes on in JavaScript.
 */
const WS_ACCELERATORS: ReadonlySet<string> = new Set(['bufferutil', 'utf-8-validate']);

function isAllowedExternal(specifier: string, native = false): boolean {
  if (native) return isBuiltin(specifier);
  return (
    WS_ACCELERATORS.has(specifier) ||
    [
      'cloudflare:email',
      'cloudflare:node',
      'cloudflare:sockets',
      'cloudflare:workers',
      'cloudflare:workflows',
    ].includes(specifier) ||
    (isBuiltin(specifier) && ALLOWED_BUILTINS.has(specifier.replace(/^node:/u, '')))
  );
}

/**
 * The built-ins the linked ES modules (`linked-externals.ts`) may import beyond `ALLOWED_BUILTINS`.
 * `process` is not in that list because the app bundle never leaves it external: `stubPlugin`
 * answers every `import` and `require` of it with the global (`PROCESS_SOURCE` in
 * `loader-hooks.ts`). The linked modules are bundled without that plugin, so there it stays
 * external — an `import` as it was written, and a bundled CommonJS module's `require` as a call of
 * the one Rolldown makes with `createRequire(import.meta.url)` — and workerd answers both with the
 * global under the Function's compatibility date and flags, as `linked-process-audit.test.ts` loads
 * each to show.
 */
const LINKED_ESM_BUILTINS: ReadonlySet<string> = new Set(['process']);

type AuditMode = 'worker' | 'node-placement' | 'node';

function isAllowedTargetExternal(
  specifier: string,
  mode: AuditMode,
  allowLinkedEsmBuiltins = false,
): boolean {
  if (mode === 'node-placement')
    return isAllowedExternal(specifier, true) || isAllowedExternal(specifier);
  return (
    isAllowedExternal(specifier, mode === 'node') ||
    (allowLinkedEsmBuiltins &&
      isBuiltin(specifier) &&
      LINKED_ESM_BUILTINS.has(specifier.replace(/^node:/u, '')))
  );
}

/**
 * The uses of the loader Next.js's own code makes that the bundler could not follow, known — as
 * the built-ins above are — to be reached only where they work: the Turbopack runtime's
 * `externalImport(id)`, an `import()` of an external of the build, which here is a Node
 * built-in; the server runtime's `import(e)` of a module it is handed; the Turbopack runtime's
 * `externalRequire.resolve`, a `require.resolve` for a module that asks the runtime to; the
 * loader the same runtime keeps on its module context (`contextPrototype.t`, `typeof require
 * === "function" ? require : ...`), for a module compiled to ask the runtime for it; and the
 * resolver the require hook keeps for the aliases it installs (`isRequireHookResolver`). They stay
 * in the record, for a Next.js that moves them to show in a diff; a use of the loader anywhere
 * else fails the build.
 *
 * The edge bundle's chunks carry a Turbopack runtime of their own, with the same three: an
 * `import()` of an external of the build, the `require.resolve` it offers a module that asks for
 * one, and the loader it keeps on its module context for a module compiled to ask the runtime for
 * it. None is reached: the edge build inlines every dependency, having no external to leave.
 *
 * That runtime is inlined — minified, unless the application turns Turbopack's minifier off
 * (`experimental.turbopackMinify: false`, which `middleware-basic` does), when it reads as the
 * Node.js runtime's does — into the chunk Turbopack builds from Next.js's edge-wrapper
 * template, which is the entry chunk of every edge entrypoint and carries no application code —
 * the wrapper's own body is a load by module id. The exception is tied to that chunk by name, so
 * a dynamic `import()` an application makes, which lands in a chunk of its own, is refused as it
 * is anywhere else. A Turbopack that names the chunk otherwise fails the build here, which is
 * where the question belongs.
 *
 * What identifies the chunk is the template it was built from, and only that. The hashes on either
 * side of the template's name are Turbopack's, and their alphabet is not one to enumerate: it was
 * taken for letters, digits, `-` and `_` until a build produced `11s91~v`, which failed an audit
 * over a character nothing here has any business having an opinion about. So the hashes are
 * whatever is not a path separator, and the name is read for the one part of it that means
 * something.
 */
const ALLOWED_DYNAMIC_LOADS: readonly RegExp[] = [
  // The Workflow SDK's loader for a World named by `WORKFLOW_TARGET_WORLD` (`createWorld` in
  // `@workflow/core`'s `runtime/world.ts`), which turns a path into a `file://` URL to import. It is
  // reached only when no World was registered, and a deployment that carries the SDK has its host's
  // registered before any route runs (`workflowWorldModule`); in a Function it could only fail, as
  // there is no file to import. Turbopack puts the SDK in whichever chunk it likes.
  /^\.next\/server\/chunks\/[^:]+:\d+: import\(function\([\w$]+\) \{\s*if \([\w$]+\.startsWith\("file:\/\/"\)\) return [\w$]+;/u,
  /^\.next\/server\/chunks\/(?:ssr\/)?\[turbopack\]_runtime\.js:\d+: (?:import\(|require\.resolve\(|contextPrototype\.t = typeof require )/u,
  /^\.next\/server\/edge\/chunks\/(?:ssr\/)?[^/]+_next_dist_esm_build_templates_edge-wrapper_[^/]+\.js:\d+: (?:import\(|require\.resolve\(|\w+\.t = "function" == typeof require \? require :|contextPrototype\.t = typeof require === "function" \? require :)/u,
  /^next\/dist\/compiled\/next-server\/[\w-]+\.runtime\.prod\.js:\d+: import\(/u,
];

/**
 * The statement the require hook keeps its resolver by (`next/dist/server/require-hook.js`), as the
 * record shows it: the binding under any name, which the bundle renames (`manglePackagesPlugin`),
 * and the value it keeps.
 */
const REQUIRE_HOOK_RESOLVER =
  /^next\/dist\/server\/require-hook\.js:\d+: (?:const|let) [\w$]+ = (?<value>.+)$/u;
/** The value that statement keeps: the resolver of whichever loader the code is run by. */
const RESOLVER_VALUE =
  'process.env.NEXT_MINIMAL ? __non_webpack_require__.resolve : require.resolve;';

/**
 * Whether a load is the resolver the require hook keeps for the aliases it installs: `let resolve =
 * process.env.NEXT_MINIMAL ? __non_webpack_require__.resolve : require.resolve;`, its binding under
 * whatever name the bundle gave it, and the value exactly that. The record shows the statement whole
 * (`DYNAMIC_LOAD_TEXT`, in `dynamic-loads.ts`): cut short, `require.resolve` could not be told from
 * the loader itself. The loader kept under any name — `const loader = require`, or `require` where
 * `require.resolve` was — is refused as any other use of it is, and so is a statement too long to
 * be shown whole.
 */
function isRequireHookResolver(load: string): boolean {
  return REQUIRE_HOOK_RESOLVER.exec(load)?.groups?.['value'] === RESOLVER_VALUE;
}

/** Where the patterns above find the build's output: `.next`, unless `distDir` says otherwise. */
const NAMED_OUTPUT = '.next';

/**
 * Where a project's build output is, as the record names a file of it (`displayPath`): `.next`, and
 * otherwise wherever its `distDir` put it — `build` for `distDir: 'build'`, `../.next` for a package
 * that writes it beside itself, as a monorepo's tools do (`upward-distdir`).
 */
export function outputNameOf(projectDir: string, distDir: string): string {
  return displayPath(projectDir, distDir);
}

/**
 * Whether a load is one of those above, read with the build's output named `.next/` as they name it.
 * Read as it is, every build whose output is anywhere else failed the audit on the Turbopack
 * runtime's own loads.
 */
function isAllowedDynamicLoad(load: string, output: string): boolean {
  const named =
    output !== NAMED_OUTPUT && load.startsWith(`${output}/`)
      ? `${NAMED_OUTPUT}${load.slice(output.length)}`
      : load;
  return (
    ALLOWED_DYNAMIC_LOADS.some((pattern) => pattern.test(named)) || isRequireHookResolver(named)
  );
}

/**
 * Whether the code of `bundle`, whose source matches `pattern`, is what matches it: a module's, or the
 * require of a module left to the Function's own resolver, which the bundler may write outside every
 * module. What is left is text — a page that says `runInNewContext`, in prose or in an example.
 */
function isForbiddenCode(pattern: RegExp, bundle: BundleDependencies): boolean {
  return (
    bundle.forbidden?.includes(String(pattern)) === true ||
    bundle.externals.some((specifier) => pattern.test(`require("${specifier}")`))
  );
}

/** Whether a bundle's source still matches; one too long to be read is taken at its record's word. */
function survives(pattern: RegExp, source: string | undefined): boolean {
  return source === undefined || pattern.test(source);
}

export class AuditError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AuditError';
  }
}

/**
 * A file the application reads, under a name the Function already carries a module of its own under
 * — `runtime.json`, the deployment's manifest, say. The file is found at its path in the project,
 * and the application would be handed that module where it asked for its file, so the build is
 * refused rather than one silently read in place of the other.
 */
export function auditTracedFiles(
  kind: string,
  modules: readonly { readonly name: string }[],
  files: readonly { readonly name: string }[],
): void {
  const taken = new Set(modules.map((module) => module.name));
  const clashing = files.filter((file) => taken.has(file.name)).map((file) => file.name);
  if (clashing.length > 0) {
    throw new AuditError(
      `@stayingupwind/adapter: the application reads ${clashing.join(', ')}, which the ${kind} Function carries a module of its own under; rename the file`,
    );
  }
}

/**
 * What Cloudflare will refuse to accept, refused here instead.
 *
 * A Function that is too large fails at upload, long after the build that made it and with a
 * message about a number rather than about a deployment. WebAssembly is what makes this worth
 * checking: `@vercel/og`'s two modules are 1.4 MiB on their own, and an application may bring
 * more.
 *
 * The message carries the heaviest modules rather than pointing at `dependencies.json`: the
 * build throws here, before that file is written, so in exactly the case where the breakdown is
 * wanted there would be none to read. Beside them are the many that are small each and heavy
 * together, and the heaviest of what the code was bundled from, since all the code of an application
 * is one module, whose name says nothing of what makes it large.
 */
export function auditFunctionSize(
  kind: string,
  upload: FunctionUpload & { readonly contents?: CodeContents | undefined },
  deferred = false,
): void {
  // A Function the caller is still weighing (`deferSizeAudit`) is held to the limit once it is final.
  const over = deferred ? undefined : overLimit(upload.size);
  if (over === undefined) {
    return;
  }
  const modules = upload.modules.map(({ name, blob }) => ({ name, bytes: blob.byteLength }));
  const parts = codeParts(upload.contents ?? {});
  throw new AuditError(
    [
      `@stayingupwind/adapter: the ${kind} server bundle is ${over}; its largest modules are ${heaviest(modules)}`,
      ...heaviestKind(modules),
      ...(parts.length > 0
        ? [
            `Its code is ${String(parts.length)} built files and packages, the largest of them ${heaviest(parts)}`,
          ]
        : []),
      `How to make a Function smaller, and when its routes can be split: ${LARGE_APPS_DOC}`,
    ].join('\n'),
  );
}

/**
 * Refuse a Function one of whose modules is named as another's directory. workerd mounts every
 * module under `/bundle` as a file system, which cannot hold both, and then answers every read there
 * with an internal error: a linked package's subpath beside a deeper one of its own, say
 * (`linked-externals.ts`). Deferred, as the size is, while a layout is only weighed: one that puts
 * the two in Functions of their own has nothing to refuse. Every Worker of the layout uploaded is
 * held to it (`appFunctionsOf`), whichever pass weighed it.
 */
export function auditModuleNames(
  kind: string,
  modules: readonly { readonly name: string }[],
  deferred = false,
): void {
  if (deferred) return;
  const names = new Set(modules.map((module) => module.name));
  for (const name of names) {
    for (let at = name.indexOf('/'); at !== -1; at = name.indexOf('/', at + 1)) {
      const directory = name.slice(0, at);
      if (names.has(directory)) {
        throw new AuditError(
          `@stayingupwind/adapter: the ${kind} Function carries a module named ${directory} and another under it, ${name}; workerd cannot mount a module as the directory of another`,
        );
      }
    }
  }
}

/**
 * What would fail the Function in one of its bundles: the source as rendered, and its record. The
 * source is asked for only where the record has something to look for in it, which most have not: it
 * is as long as the application, and is not what the bundle is weighed or uploaded by.
 */
function problemsIn(
  source: () => string | undefined,
  bundle: BundleDependencies,
  output: string,
  target: { readonly mode?: AuditMode; readonly linked?: boolean } = {},
): string[] {
  const { mode = 'worker', linked = false } = target;
  const forbidden = mode === 'worker' ? FORBIDDEN_IN_APP : [];
  const problems = forbidden
    .filter(([pattern]) => isForbiddenCode(pattern, bundle) && survives(pattern, source()))
    .map(([pattern, what]) => `${what} survived bundling (${String(pattern)})`);
  for (const external of bundle.externals) {
    if (!isAllowedTargetExternal(external, mode, linked)) {
      problems.push(
        `${external} is imported but not known to be provided by the deployment runtime`,
      );
    }
  }
  // Counted rather than looked up: two loads on one line of a minified module read the same, and
  // one of them being guarded says nothing of the other.
  const guarded = new Map<string, number>();
  if (bundle.guardedRequires !== undefined) {
    for (const load of bundle.guardedRequires) {
      guarded.set(load, (guarded.get(load) ?? 0) + 1);
    }
  }
  for (const dynamic of bundle.dynamicRequires) {
    const left = guarded.get(dynamic) ?? 0;
    if (mode !== 'node' && left > 0) {
      guarded.set(dynamic, left - 1);
    } else if (!isAllowedDynamicLoad(dynamic, output)) {
      problems.push(`a load the bundler could not follow: ${dynamic}`);
    }
  }
  return problems;
}

/**
 * The source of each bundle a Function has, `undefined` for one longer than a string can be
 * (`sourceOf`). Read as it is asked for, which most builds never do (`problemsIn`).
 */
export interface FunctionSources {
  readonly app: string | undefined;
  readonly edge?: string | undefined;
  readonly linked?: string | undefined;
}

/** Fail the build on what would fail the Function: each of its bundles is held to the same rules. */
export function auditFunction(
  kind: string,
  sources: FunctionSources,
  dependencies: FunctionDependencies<FunctionWeight>,
  output = NAMED_OUTPUT,
): void {
  auditTarget(kind, sources, dependencies, { output, mode: 'worker' });
}

/** Native proof permits real Node built-ins, never unrelated unresolved/dynamic loads. */
export function auditNodeFunction(
  kind: string,
  sources: FunctionSources,
  dependencies: FunctionDependencies<FunctionWeight>,
  output = NAMED_OUTPUT,
): void {
  auditTarget(kind, sources, dependencies, { output, mode: 'node' });
}

/** Guard-admitted Worker-only routes may be separated before the final strict Node target audit. */
export function auditNativePlacement(
  kind: string,
  sources: FunctionSources,
  dependencies: FunctionDependencies<FunctionWeight>,
  output = NAMED_OUTPUT,
): void {
  auditTarget(kind, sources, dependencies, { output, mode: 'node-placement' });
}

function auditTarget(
  kind: string,
  sources: FunctionSources,
  dependencies: FunctionDependencies<FunctionWeight>,
  target: { output: string; mode: AuditMode },
): void {
  const { output, mode } = target;
  const problems = problemsIn(() => sources.app, dependencies, output, { mode });
  if (dependencies.edge !== undefined) {
    problems.push(...problemsIn(() => sources.edge, dependencies.edge, output, { mode }));
  }
  if (dependencies.linked !== undefined) {
    problems.push(
      ...problemsIn(() => sources.linked, dependencies.linked, output, { mode, linked: true }),
    );
  }
  if (problems.length > 0) {
    const list = problems.map((problem) => `  - ${problem}`).join('\n');
    throw new AuditError(`@stayingupwind/adapter: the ${kind} Function would not run:\n${list}`);
  }
}
