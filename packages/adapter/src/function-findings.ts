import { isBuiltin } from 'node:module';

import type { BundleDependencies, DependencyWarning } from './dependencies.ts';
import { escapeRegExp } from './escape-regexp.ts';
import type { HoldersOf } from './external-importers.ts';
import { FORBIDDEN_IN_APP } from './forbidden-code.ts';

/**
 * What the audit of a Function (`auditFunction`) finds in each of its bundles that would fail there:
 * code Workers do not run, modules no Function has, and loads of modules the bundler did not see. What
 * every request would meet stops the build. What a package has in a part of it, which the application
 * may never reach, it is told of (`build-warnings.ts`).
 */

/**
 * The Node built-ins a Function may import, with or without the `node:` prefix: what the bundled
 * Next.js — and what an application bundles beside it, an error reporter say — reaches for today.
 * Under `nodejs_compat` every built-in import resolves — the ones workerd does not implement are
 * stubs that throw when used — so this is not what starts the Function but what is known to be
 * reached only where it works, by the runtime tests. Any other is a question — does workerd implement
 * it, and is it called? — and the build names the package that asks for it.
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

/** The built-ins no Worker has, where every other is at least a module that throws when it is used. */
export const MISSING_BUILTINS: ReadonlySet<string> = new Set([
  'ffi',
  'quic',
  'sea',
  'test/reporters',
  'vfs',
]);

function isAllowedExternal(specifier: string, native = false): boolean {
  if (native) return isBuiltin(specifier);
  return (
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

export type AuditMode = 'worker' | 'node-placement' | 'node';

export function isAllowedTargetExternal(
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
 * in the record, for a Next.js that moves them to show in a diff; another use of the loader in
 * Next.js's own code fails the build (`NEXT_OWN`), and one in a package is told of.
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
 * a dynamic `import()` an application makes, which lands in a chunk of its own, is told of as it is
 * anywhere else.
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
  // there is no file to import. Turbopack puts the SDK in whichever chunk it likes, and webpack in
  // the route's own file where a single route has it.
  /^\.next\/server\/(?:app|chunks)\/[^:]+:\d+: import\(function\([\w$]+\) \{\s*if \([\w$]+\.startsWith\("file:\/\/"\)\) return [\w$]+;/u,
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
 * `require.resolve` was — is refused, as any other use of it in Next.js's own code is, and so is a
 * statement too long to be shown whole.
 */
function isRequireHookResolver(load: string): boolean {
  return REQUIRE_HOOK_RESOLVER.exec(load)?.groups?.['value'] === RESOLVER_VALUE;
}

/** Where the patterns above find the build's output: `.next`, unless `distDir` says otherwise. */
export const NAMED_OUTPUT = '.next';

/** A use as the record names it, read with the build's output named `.next/`, as the patterns do. */
function outputNamed(use: string, output: string): string {
  return output !== NAMED_OUTPUT && use.startsWith(`${output}/`)
    ? `${NAMED_OUTPUT}${use.slice(output.length)}`
    : use;
}

/**
 * Whether a load is one of those above. Read as it is, every build whose output is anywhere but in
 * `.next` failed the audit on the Turbopack runtime's own loads.
 */
function isAllowedDynamicLoad(load: string, output: string): boolean {
  const named = outputNamed(load, output);
  return (
    ALLOWED_DYNAMIC_LOADS.some((pattern) => pattern.test(named)) || isRequireHookResolver(named)
  );
}

/**
 * Next.js's own code, as the record names its files: its package, the runtimes the bundler writes
 * into the build's output, and the chunk its edge wrapper is built into. A use here of what Workers
 * lack is one of every application, and one the adapter has yet to answer for: a release of Next.js
 * that brings it shows by its build failing.
 */
const NEXT_OWN: readonly RegExp[] = [
  /^next\//u,
  /^\.next\/server\/chunks\/(?:ssr\/)?\[turbopack\]_runtime\.js(?::|$)/u,
  /^\.next\/server\/edge\/chunks\/(?:ssr\/)?[^/]+_next_dist_esm_build_templates_edge-wrapper_/u,
  /^\.next\/server\/(?:edge-runtime-webpack|webpack-(?:api-)?runtime)\.js(?::|$)/u,
];

/** Something in a bundle that fails if it is reached. */
interface Finding {
  readonly problem: string;
  readonly what: string;
  /** Matches the uses of it in a file's code, where `at` has no more than the files. */
  readonly sought?: RegExp;
  /** The uses of it, each beginning with its file; empty where nothing says who makes them. */
  readonly at: readonly string[];
  /** Whether it stops a Worker's build, whoever has it. */
  readonly refused?: boolean;
  /** Whether it fails under Node.js as well, and is nothing to tell of a build for Workers. */
  readonly failsAnywhere?: boolean;
}

const LOADED_BY_NAME = 'modules loaded by a name worked out at run time';

/** Whether a bundle's source still matches; one too long to be read is taken at its record's word. */
function survives(pattern: RegExp, source: string | undefined): boolean {
  return source === undefined || pattern.test(source);
}

/** The code of `FORBIDDEN_IN_APP` that a bundle has. */
function forbiddenCodeIn(source: () => string | undefined, bundle: BundleDependencies): Finding[] {
  return FORBIDDEN_IN_APP.flatMap(({ pattern, what, runsWithout }) => {
    // The require of a module left to the Function's own resolver may be written outside every module.
    const asked = bundle.externals.filter((specifier) => pattern.test(`require("${specifier}")`));
    const files = bundle.forbidden?.[String(pattern)] ?? [];
    // What else matches is text: a page that says `runInNewContext`, in prose or in an example.
    if (files.length === 0 && asked.length === 0) return [];
    if (!survives(pattern, source())) return [];
    const at = [...files, ...asked.flatMap((specifier) => bundle.importedBy?.[specifier] ?? [])];
    return [
      {
        problem: `${what} survived bundling (${String(pattern)})`,
        what: runsWithout ?? what,
        sought: pattern,
        at,
        refused: runsWithout === undefined,
      },
    ];
  });
}

/** Matches where code asks for a module, by a `require` or by what a bundler made of an import. */
function requestFor(specifier: string): RegExp {
  // eslint-disable-next-line security/detect-non-literal-regexp -- escaped, and asked of the build's own chunks.
  return new RegExp(`\\(\\s*["'\`]${escapeRegExp(specifier)}["'\`]`, 'u');
}

/** The modules a bundle asks for that no Function is known to have. */
function missingIn(bundle: BundleDependencies, mode: AuditMode, linked: boolean): Finding[] {
  const unknown = bundle.externals.filter((name) => !isAllowedTargetExternal(name, mode, linked));
  // A package the runtime imports lazily may name one that nobody installed, on any target.
  const unresolved = linked ? [] : (bundle.unresolved ?? []);
  return [...unknown, ...unresolved].map((specifier) => {
    return {
      problem: `${specifier} is imported but not known to be provided by the deployment runtime`,
      what: isBuiltin(specifier) ? `node:${specifier.replace(/^node:/u, '')}` : specifier,
      sought: requestFor(specifier),
      at: bundle.importedBy?.[specifier] ?? [],
      // One module of its own fails as it is imported, and the application's one bundle as it starts.
      refused: !linked && bundle.atStart?.includes(specifier) === true,
      failsAnywhere: !isBuiltin(specifier),
    };
  });
}

/** The loads the bundler could not follow, but for Next.js's own known ones. */
function loadsIn(bundle: BundleDependencies, mode: AuditMode, output: string): Finding[] {
  // Counted rather than looked up: two loads on one line of a minified module read the same, and
  // one of them being guarded says nothing of the other.
  const guarded = new Map<string, number>();
  if (bundle.guardedRequires !== undefined) {
    for (const load of bundle.guardedRequires) {
      guarded.set(load, (guarded.get(load) ?? 0) + 1);
    }
  }
  return bundle.dynamicRequires.flatMap((load) => {
    const left = guarded.get(load) ?? 0;
    if (mode !== 'node' && left > 0) {
      guarded.set(load, left - 1);
      return [];
    }
    return isAllowedDynamicLoad(load, output)
      ? []
      : [
          {
            problem: `a load the bundler could not follow: ${load}`,
            what: LOADED_BY_NAME,
            at: [load],
          },
        ];
  });
}

/**
 * What would fail in one of a Function's bundles: the source as rendered, and its record. The source
 * is asked for only where the record has something to look for in it, which most have not: it is as
 * long as the application, and is not what the bundle is weighed or uploaded by.
 */
export function findingsIn(
  source: () => string | undefined,
  bundle: BundleDependencies,
  target: { readonly output: string; readonly mode: AuditMode; readonly linked?: boolean },
): Finding[] {
  const { output, mode, linked = false } = target;
  return [
    ...(mode === 'worker' ? forbiddenCodeIn(source, bundle) : []),
    ...missingIn(bundle, mode, linked),
    ...loadsIn(bundle, mode, output),
  ];
}

/** Whether a finding stops the build: what every request would meet, or what nothing says who has. */
export function isRefused({ at, refused }: Finding, mode: AuditMode, output: string): boolean {
  if (mode !== 'worker' || refused === true || at.length === 0) return true;
  return at.some((use) => NEXT_OWN.some((own) => own.test(outputNamed(use, output))));
}

/** The package a file is in, as the record names it (`displayPath`); `undefined` for any other. */
function packageNamedIn(use: string, bundle: BundleDependencies): string | undefined {
  const [head = '', second = ''] = use.split('/', 2);
  const name = use.startsWith('@') ? `${head}/${second}` : head;
  return Object.hasOwn(bundle.packages, name) ? name : undefined;
}

/** Who has what was found, and in which of their files. */
function holdersOfFinding(
  { at, sought }: Finding,
  bundle: BundleDependencies,
  holdersOf: HoldersOf | undefined,
): Pick<DependencyWarning, 'at' | 'package'>[] {
  return at.flatMap((use) => {
    const name = packageNamedIn(use, bundle);
    if (name !== undefined) return [{ package: name, at: [use] }];
    const holders = (sought && holdersOf?.(use, sought)) ?? [];
    return holders.length === 0 ? [{ at: [use] }] : holders;
  });
}

/** What a build goes on with, by package: each thing once, with every place it is in. */
export function warningsOf(
  findings: readonly Finding[],
  bundle: BundleDependencies,
  holdersOf: HoldersOf | undefined,
): DependencyWarning[] {
  return findings.flatMap((finding) => {
    if (finding.failsAnywhere === true) return [];
    const holders = holdersOfFinding(finding, bundle, holdersOf);
    return holders.map((holder) => ({ ...holder, what: finding.what }));
  });
}

/** As many files as a refusal names. */
const MAX_NAMED = 3;

/** What a refusal says of a finding: what it is, and in whose code, where that is not said yet. */
export function refusalOf(
  finding: Finding,
  bundle: BundleDependencies,
  holdersOf: HoldersOf | undefined,
): string {
  if (finding.sought === undefined) return finding.problem;
  const holders = holdersOfFinding(finding, bundle, holdersOf);
  const files = [...new Set(holders.flatMap(({ at = [] }) => at))];
  if (files.length === 0) return finding.problem;
  const more = files.length - MAX_NAMED;
  const rest = more > 0 ? ` and ${String(more)} more` : '';
  return `${finding.problem} (in ${files.slice(0, MAX_NAMED).join(', ')}${rest})`;
}

/** Warnings with each package's of a kind made one. */
export function mergedWarnings(warnings: readonly DependencyWarning[]): DependencyWarning[] {
  const merged = new Map<string, DependencyWarning>();
  for (const warning of warnings) {
    const key = JSON.stringify([warning.package, warning.what]);
    const known = merged.get(key);
    const at = [known?.at ?? [], warning.at ?? []].flat();
    const entries = [known?.entries ?? [], warning.entries ?? []].flat();
    merged.set(key, {
      ...warning,
      ...(at.length > 0 && { at: [...new Set(at)] }),
      ...(entries.length > 0 && { entries: [...new Set(entries)] }),
    });
  }
  return [...merged.values()];
}
