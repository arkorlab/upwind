import { isBuiltin } from 'node:module';
import path from 'node:path';

import type { FunctionModule } from '@stayingupwind/core/bundle';

import type { DynamicLoad } from './dynamic-loads.ts';
import {
  type AuditMode,
  findingsIn,
  isAllowedTargetExternal,
  isRefused,
  mergedWarnings,
  MISSING_BUILTINS,
  NAMED_OUTPUT,
  warningsOf,
} from './function-findings.ts';
import { lineInFile } from './load-visits.ts';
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
   * Specifiers no module was found for: a package's optional companion that is not installed. One that
   * is asked for as it runs fails in the Function as it does under Node.js. Recorded, not refused, but
   * where Next.js itself asks, or `atStart`.
   */
  readonly unresolved?: readonly string[];
  /**
   * Of the two above, the ones the bundle imports as it starts and no Function has: it would not start.
   * Absent where there are none.
   */
  readonly atStart?: readonly string[];
  /**
   * The files that ask for each of `unresolved`, and of the built-ins not known to work
   * (`ALLOWED_BUILTINS`).
   */
  readonly importedBy?: Readonly<Record<string, readonly string[]>>;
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
   * (`module.require`): each one fails at run time. Named by file, the line (`lineInFile`), and the
   * call or the statement.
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
   * The patterns of `FORBIDDEN_IN_APP` a module's code matches, each with the files it matches in
   * (`forbiddenInChunks`); absent where there are none.
   */
  readonly forbidden?: Readonly<Record<string, readonly string[]>>;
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
  /** What fails in the Function if a request gets to it; absent where nothing is known to. */
  readonly warnings?: readonly DependencyWarning[];
}

/**
 * Something Workers cannot run in a Function that runs without it: part of a package, as a rule, that
 * the application may have no use for. The build goes on, and says so (`build-warnings.ts`).
 */
export interface DependencyWarning {
  /** The package it is in; absent for the application's own code. */
  readonly package?: string;
  readonly what: string;
  /** The uses of it, each beginning with its file. */
  readonly at?: readonly string[];
  /** The entries whose code has it, by id: said of a native addon. */
  readonly entries?: readonly string[];
  /** What does the same on Workers, where something is known to. */
  readonly instead?: string;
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
  /** Specifiers the bundler found nothing for. */
  readonly unresolved?: readonly string[];
  /** What the bundle imports as it starts, as Rolldown lists it. */
  readonly atStart?: readonly string[];
  /** The modules that ask for each of `externals` and `unresolved`. */
  readonly importers?: Importers;
  readonly patches: readonly AppliedPatch[];
  readonly stubs: readonly string[];
  /** `.wasm` the bundler resolved to the Function's own module, as `<file> -> <global>`. */
  readonly wasmModules: readonly string[];
  readonly compiledWasmModules?: readonly CompiledWasmModule[];
  /** `require` and `import()` calls the bundler could not follow, where each module makes them. */
  readonly dynamicLoads: readonly DynamicLoad[];
  /** The patterns a Worker's Function may not match, with the modules whose code matches each. */
  readonly forbidden: ReadonlyMap<string, readonly string[]>;
}

/** Who asks for a module the bundler left to the Function: the files, by the name each asks by. */
export type Importers = Map<string, Set<string>>;

export function noteImporter(
  importers: Importers,
  specifier: string,
  importer: string | undefined,
): void {
  const known = importers.get(specifier) ?? new Set();
  importers.set(specifier, known);
  if (importer !== undefined) known.add(importer);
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

/** Where the package a file belongs to is installed (`packageOf`). */
export function packageRootOf(file: string): string | undefined {
  const name = packageOf(file);
  return name === undefined
    ? undefined
    : file.slice(0, file.lastIndexOf(NODE_MODULES) + NODE_MODULES.length + name.length);
}

/**
 * A file as the record names it: from the project for its own, from the package for a
 * dependency's; a module that is not a file (a stub) by its id.
 */
export function displayPath(projectDir: string, file: string): string {
  if (!path.isAbsolute(file)) {
    // A bundler's own module is marked with a leading NUL, the convention for a virtual one.
    return file.replace(/^\0/u, '');
  }
  const at = file.lastIndexOf(NODE_MODULES);
  const inside = at === -1 ? undefined : file.slice(at + NODE_MODULES.length);
  return (inside ?? path.relative(projectDir, file)).split(path.sep).join('/');
}

/**
 * Where a project's build output is, as the record names a file of it (`displayPath`): `.next`, and
 * otherwise wherever its `distDir` put it — `build` for `distDir: 'build'`, `../.next` for a package
 * that writes it beside itself, as a monorepo's tools do (`upward-distdir`).
 */
export function outputNameOf(projectDir: string, distDir: string): string {
  return displayPath(projectDir, distDir);
}

/** The Function as it will be uploaded: the modules it carries, and what they weigh together. */
export interface FunctionUpload<Size extends FunctionWeight = FunctionWeight> {
  readonly modules: readonly FunctionModule[];
  readonly size: Size;
}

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
const HEAVIEST_MODULES = 5;

function mib(bytes: number): string {
  return `${(bytes / MIB).toFixed(MIB_DIGITS)} MiB`;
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
  const displayed = (files: Iterable<string>): string[] =>
    [...files].map((file) => displayPath(projectDir, file)).toSorted((a, b) => a.localeCompare(b));
  const unresolved = new Set(trace.unresolved);
  const atStart = (trace.atStart ?? []).filter((specifier) => {
    return isBuiltin(specifier)
      ? MISSING_BUILTINS.has(specifier.replace(/^node:/u, ''))
      : !specifier.startsWith('cloudflare:');
  });
  const asked = [...(trace.importers ?? [])]
    .filter(
      ([specifier]) =>
        unresolved.has(specifier) || !isAllowedTargetExternal(specifier, 'worker', true),
    )
    .map(([specifier, files]) => [specifier, displayed(files)] as const)
    .toSorted(([a], [b]) => a.localeCompare(b));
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
    ...(atStart.length > 0 && { atStart }),
    ...(asked.length > 0 && { importedBy: Object.fromEntries(asked) }),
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
    ...(trace.forbidden.size > 0 && {
      forbidden: Object.fromEntries(
        [...trace.forbidden].map(([pattern, files]) => [pattern, displayed(files)]),
      ),
    }),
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
  return `${displayPath(projectDir, load.file)}:${lineInFile(load)}: ${load.text}`;
}

function moduleRecord(module: FunctionModule): { name: string; type: string; bytes: number } {
  return { name: module.name, type: module.type, bytes: module.blob.byteLength };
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
 * wanted there would be none to read.
 */
export function auditFunctionSize(kind: string, upload: FunctionUpload, deferred = false): void {
  // A Function the caller is still weighing (`deferSizeAudit`) is held to the limit once it is final.
  const over = deferred ? undefined : overLimit(upload.size);
  if (over === undefined) {
    return;
  }
  const heaviest = upload.modules
    .toSorted((left, right) => right.blob.byteLength - left.blob.byteLength)
    .slice(0, HEAVIEST_MODULES)
    .map((module) => `${module.name} (${mib(module.blob.byteLength)})`);
  throw new AuditError(
    `@stayingupwind/adapter: the ${kind} server bundle is ${over}; its largest modules are ${heaviest.join(', ')}`,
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
 * Fail the build on what would fail the Function: each of its bundles is held to the same rules. What
 * comes back is what fails for a request that gets to it alone.
 */
export function auditFunction(
  kind: string,
  sources: { readonly app: string; readonly edge?: string; readonly linked?: string },
  dependencies: FunctionDependencies<FunctionWeight>,
  output = NAMED_OUTPUT,
): DependencyWarning[] {
  return auditTarget(kind, sources, dependencies, { output, mode: 'worker' });
}

/** Native proof permits real Node built-ins, never unrelated unresolved/dynamic loads. */
export function auditNodeFunction(
  kind: string,
  sources: Parameters<typeof auditFunction>[1],
  dependencies: FunctionDependencies<FunctionWeight>,
  output = NAMED_OUTPUT,
): void {
  auditTarget(kind, sources, dependencies, { output, mode: 'node' });
}

/** Guard-admitted Worker-only routes may be separated before the final strict Node target audit. */
export function auditNativePlacement(
  kind: string,
  sources: Parameters<typeof auditFunction>[1],
  dependencies: FunctionDependencies<FunctionWeight>,
  output = NAMED_OUTPUT,
): void {
  auditTarget(kind, sources, dependencies, { output, mode: 'node-placement' });
}

function auditTarget(
  kind: string,
  sources: Parameters<typeof auditFunction>[1],
  dependencies: FunctionDependencies<FunctionWeight>,
  target: { output: string; mode: AuditMode },
): DependencyWarning[] {
  const { output, mode } = target;
  const bundles = [
    { source: sources.app, bundle: dependencies, linked: false },
    { source: sources.edge, bundle: dependencies.edge, linked: false },
    { source: sources.linked, bundle: dependencies.linked, linked: true },
  ].flatMap(({ source, bundle, linked }) => {
    return source === undefined || bundle === undefined
      ? []
      : [{ bundle, findings: findingsIn(source, bundle, { ...target, linked }) }];
  });
  const problems = bundles.flatMap(({ findings }) =>
    findings.filter((finding) => isRefused(finding, mode, output)),
  );
  if (problems.length > 0) {
    const list = problems.map(({ problem }) => `  - ${problem}`).join('\n');
    throw new AuditError(`@stayingupwind/adapter: the ${kind} Function would not run:\n${list}`);
  }
  return mergedWarnings(bundles.flatMap(({ findings, bundle }) => warningsOf(findings, bundle)));
}
