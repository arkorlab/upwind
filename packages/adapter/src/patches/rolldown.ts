import { readFile } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import path from 'node:path';

import type { Plugin } from 'rolldown';

import { buildPaths } from '../build-paths.ts';
import { jsLiteral } from '../codegen.ts';
import { arkorWasmGlobal, type WasmCollector } from '../wasm.ts';
import {
  isStubbedModule,
  NODE_MODULE_MODULE,
  NODE_VM_MODULE,
  PREVIEW_DATA_MODULE,
  stubSourceFor,
} from './loader-hooks.ts';
import { type Patch, type PatchContext, type PatchResult, targets } from './types.ts';
import { OTEL_API, VENDORED_OTEL_API } from './vendored-otel.ts';

/**
 * Where the patches meet the bundler. Rolldown loads each file once; a file a patch targets is
 * rewritten as it is loaded, and what the patch reports is handed to `onApplied` for the
 * dependency record. Another bundler would need only another version of this file.
 *
 * More than one patch may claim the same file — one names it, another finds it by what is in it —
 * so they are applied in order and each sees what the one before left. A patch whose `marker`
 * the file does not carry is not applied and is not recorded: it was never for that file.
 */

export interface AppliedPatch {
  readonly patch: string;
  readonly file: string;
  readonly result: PatchResult;
}

/** The same, as a Function's record has it: without what the file became, which is all of the file. */
export interface RecordedPatch extends Omit<AppliedPatch, 'result'> {
  readonly result: Omit<PatchResult, 'contents'>;
}

/** `ctx`, and the names of what has been read of it since they were last taken. */
function watched(ctx: PatchContext): {
  readonly ctx: PatchContext;
  taken(): (keyof PatchContext)[];
} {
  const read = new Set<keyof PatchContext>();
  return {
    ctx: new Proxy(ctx, {
      get(target, field: keyof PatchContext) {
        read.add(field);
        return target[field];
      },
    }),
    taken() {
      const names = [...read];
      read.clear();
      return names;
    },
  };
}

/** All that decided what a file became: its text, and the fields of the context that were read. */
export interface PatchesRead {
  readonly text: string;
  readonly fields: readonly (keyof PatchContext)[];
}

/**
 * `onRead` is told what the patches read for a file, as they said whether it is theirs and as they
 * were applied, for whoever keeps what the file became (`kept-files.ts`, `kept-bundle.ts`).
 */
export function patchesPlugin(
  patches: readonly Patch[],
  ctx: PatchContext,
  onApplied?: (applied: AppliedPatch) => void,
  onRead?: (file: string, read: PatchesRead) => void,
): Plugin {
  const external = buildPaths(ctx.projectDir, ctx.distDir).external;
  const enabled = patches.filter((patch) => patch.externalOutputOnly !== true || external);
  // None of what reads the context below waits for anything, so what was read since it was last asked
  // was read for this file, however many are loaded at once.
  const context = watched(ctx);
  return {
    name: 'arkor-patches',
    load: {
      // Tested against the id with `/` separators, whatever the platform's; so are the targets.
      filter: { id: enabled.map((patch) => patch.target) },
      async handler(id) {
        // The handler is given the id as the platform writes it, `\`-separated on Windows, where
        // the filter above read it with `/`: `targets` reads it as the filter did. `matchesFile`
        // and `apply` are handed the id as it is, since they pass it to `node:path` and `node:fs`.
        const matching = enabled.filter((candidate) => targets(candidate, id));
        if (matching.length === 0) {
          return null;
        }
        const text = await readFile(id, 'utf8');
        let source = text;
        let patched = false;
        for (const patch of matching) {
          // A file without the marker cannot depend on the patch's path check. For example,
          // only webpack files importing next/og need the check against this checkout's distDir.
          if (patch.marker !== undefined && !patch.marker(source)) {
            continue;
          }
          if (patch.matchesFile !== undefined && !patch.matchesFile(id, context.ctx)) {
            continue;
          }
          const result = patch.apply(source, id, context.ctx);
          onApplied?.({ patch: patch.name, file: id, result });
          source = result.contents;
          patched = true;
        }
        onRead?.(id, { text, fields: context.taken() });
        return patched ? { code: source, moduleType: 'js' } : null;
      },
    },
  };
}

/** The id a stubbed module is bundled under; what the dependency record lists it as. */
const STUB_ID_PREFIX = 'arkor-stub:';

/** What a Function stubs beyond what every Function does (`stubPlugin`). */
export interface StubOptions {
  /** The workflow Function, whose server modules' `node:vm` is stubbed whoever imports it. */
  readonly workflowFunction?: boolean | undefined;
  /**
   * Whether the Workflow SDK alone imports `node:vm` in the files of the build that hold this
   * Function's code (`workflow-vm.ts`): it is stubbed there then, in any but the workflow one.
   */
  readonly isVmTheSdks?: (() => Promise<boolean>) | undefined;
  /**
   * Whether a request may carry preview data this build signed: true where the build has a Pages
   * Router route, which is what sets it. False, the library that verifies it is not carried
   * (`PREVIEW_DATA_MODULE`, `loader-hooks.ts`).
   */
  readonly previewData?: boolean | undefined;
}

function stubModule(id: string): { code: string; moduleType: 'js' } {
  return { code: stubSourceFor(id.slice(STUB_ID_PREFIX.length)), moduleType: 'js' };
}

/** A file right under Next.js's `dist/server`, of its CommonJS build or its ES module one. */
const NEXT_SERVER_FILE = /[/\\]next[/\\]dist[/\\](?:esm[/\\])?server[/\\][^/\\]+$/u;

/** What Next.js's server imports by a path of its own, under the name it has outside the package. */
function publishedName(source: string, importer: string | undefined): string {
  return importer !== undefined && source.startsWith('./') && NEXT_SERVER_FILE.test(importer)
    ? `next/dist/server/${source.slice(2)}`
    : source;
}

/**
 * Module-loader hooks have nothing to hook in a Function, and resolve to an empty module; an
 * optional module of a feature the platform does not run resolves to one that says so; a module
 * workerd cannot load resolves to the adapter's own copy, and `node:process`, which its `require`
 * has not always found, to the global it is — and `node:module` to workerd's own, with a
 * `createRequire` whose `require` is handed it too (`loader-hooks.ts`). Where the Workflow SDK's
 * runtime is, `node:vm` as the server's modules import it resolves to a module that throws when
 * called (`vmStubs`); in a build with no Pages Router route, so does the library that verifies
 * preview data.
 */
export function stubPlugin(
  onStubbed?: (specifier: string) => void,
  options: StubOptions = {},
): Plugin {
  const { previewData = true } = options;
  const stubsVm = vmStubs(options);
  return {
    name: 'arkor-stubs',
    resolveId: {
      filter: {
        id: /^(?:require|import)-in-the-middle|^critters$|compiled\/(?:raw-body|ws|jsonwebtoken|fast-jwt)$|\/fast-response\.external(?:\.js)?$|^(?:node:)?(?:module|process|vm)$/u,
      },
      async handler(imported, importer) {
        // What a stub requires is the module it stands in front of: the `node:module` stub's own
        // require of `node:module` is workerd's, not the stub again.
        if (importer?.startsWith(STUB_ID_PREFIX) === true) {
          return null;
        }
        const source = publishedName(imported, importer);
        if (
          !isStubbedModule(source) &&
          !(await stubsVm(source, importer)) &&
          (previewData || !PREVIEW_DATA_MODULE.test(source))
        ) {
          return null;
        }
        onStubbed?.(source);
        // Both spellings of `node:module` are one module, as they are one object under Node.js.
        return `${STUB_ID_PREFIX}${NODE_MODULE_MODULE.test(source) ? 'node:module' : source}`;
      },
    },
    load: {
      filter: { id: /^arkor-stub:/u },
      handler: (id) => stubModule(id),
    },
  };
}

/**
 * A module the build wrote for the server: the application's own code and what it bundled, in a chunk
 * or, where webpack has a package that one route or the instrumentation hook alone asks for, in that
 * one's own file.
 */
const SERVER_MODULE = /[/\\]server[/\\](?:(?:app|chunks|pages)[/\\]|instrumentation\.js$)/u;

/**
 * Whether `node:vm`, as a module of the server's imports it, is stubbed (`NODE_VM_SOURCE` in
 * `loader-hooks.ts`): the Workflow SDK's runtime imports it for an engine it does not run here, and
 * calls nothing of it. In the workflow Function, whose modules are the SDK's flow route, it is.
 * In the application's and the middleware's it is where the SDK alone imports it, which is what an
 * application that calls `getWorld()` has. Any other use of it is left to the audit, which reports
 * it and refuses Next.js's own modules reaching for it anywhere.
 */
function vmStubs({
  workflowFunction = false,
  isVmTheSdks,
}: StubOptions): (source: string, importer: string | undefined) => Promise<boolean> {
  return async (source, importer) => {
    if (importer === undefined || !NODE_VM_MODULE.test(source) || !SERVER_MODULE.test(importer)) {
      return false;
    }
    // One answer for the Function: one use of it that is not the SDK's is enough to refuse it all.
    return workflowFunction || (await isVmTheSdks?.()) === true;
  };
}

/**
 * What the bundler leaves to the Function's own resolver: every Node built-in a module asks for,
 * under either spelling, is reported as it is resolved. (Rolldown externalizes them itself for
 * the `node` platform; what it cannot resolve at all it externalizes too, with a log — see
 * `appBundleOptions` — and the record has that as `unresolved`.)
 */
export function externalsPlugin(
  onExternal: (specifier: string, importer: string | undefined) => void,
): Plugin {
  return {
    name: 'arkor-externals',
    resolveId(source, importer) {
      if (isBuiltin(source)) {
        onExternal(source, importer);
      }
      return null;
    },
  };
}

const WORKERS_MODULE = /^cloudflare:/u;
const WORKERS_MODULE_PREFIX = '\0arkor-workers-module:';

/**
 * A module of Workers itself (`cloudflare:sockets`) that a package imports, in a bundle that is
 * CommonJS. `require` answers it with `undefined` there, at the compatibility date a Function is
 * built for: none has a default export, and that is what `require` gives. postgres.js 4 could make
 * no socket: "Cannot read properties of undefined (reading 'connect')". It is asked of `process`,
 * which has the module; an `import()` is as good, and left as it is.
 */
export function workersModulesPlugin(
  onExternal: (specifier: string, importer: string | undefined) => void,
): Plugin {
  return {
    name: 'arkor-workers-modules',
    resolveId: {
      filter: { id: WORKERS_MODULE },
      handler(source, importer, { kind }) {
        if (kind === 'dynamic-import') return null;
        onExternal(source, importer);
        return WORKERS_MODULE_PREFIX + source;
      },
    },
    load: {
      filter: { id: new RegExp(`^${WORKERS_MODULE_PREFIX}`, 'u') },
      handler(id) {
        const specifier = jsLiteral(id.slice(WORKERS_MODULE_PREFIX.length));
        return `module.exports = process.getBuiltinModule(${specifier});`;
      },
    },
  };
}

/** The id a `?module` import is bundled under; what the dependency record lists it as. */
const WASM_ID_PREFIX = 'arkor-wasm:';
/** The suffix that asks for the compiled module rather than an instantiated one. */
const MODULE_QUERY = '?module';

/**
 * A `?module` import of a `.wasm` that the app bundler is asked to resolve itself.
 *
 * Turbopack's own imports never reach here — it emits its `.wasm` next to its chunks and its
 * loader asks for them by path, which is the `wasm-loader` patch's business. This is for a
 * package bundled from `node_modules` that writes the import Vercel's edge runtime documents,
 * `import m from './x.wasm?module'`: `@vercel/og`'s edge build, which Next.js ships, is the one
 * at hand. The module becomes a read of the global the Function publishes, so the bytes travel as
 * a compiled module rather than as a string in the bundle.
 *
 * Only `?module` is claimed. The suffix is what says "give me the compiled module and do not
 * instantiate it", which is exactly what the global holds; a bare `import { f } from './x.wasm'`
 * asks to be instantiated and to re-export what the module exports, and answering it with a
 * `WebAssembly.Module` would build cleanly and then fail on the first call of `f`.
 *
 * A `.wasm` no trace offered fails the build: shipping a module the Function does not carry would
 * leave the global undefined, and the route would fail on its first request instead. One that was
 * offered is carried for the bundle that comes to hold the import (`traceOf`), and not for being
 * asked about: a bundle that was kept is asked about, and may be left aside.
 */
export function wasmModulePlugin(
  wasm: WasmCollector,
  onResolved?: (file: string, global: string) => void,
): Plugin {
  return {
    name: 'arkor-wasm-modules',
    resolveId: {
      filter: { id: /\.wasm\?module$/u },
      async handler(source, importer, options) {
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
        const resolved = await this.resolve(source.slice(0, -MODULE_QUERY.length), importer, {
          ...options,
          skipSelf: true,
        });
        if (resolved === null) {
          return null;
        }
        const sha256 = wasm.shaFor(resolved.id);
        if (sha256 === undefined) {
          throw new Error(
            `@stayingupwind/adapter: ${resolved.id} is imported as WebAssembly but no output's trace named it; the Function would carry no such module`,
          );
        }
        const global = arkorWasmGlobal(sha256);
        onResolved?.(resolved.id, global);
        return `${WASM_ID_PREFIX}${global}`;
      },
    },
    load: {
      filter: { id: /^arkor-wasm:/u },
      handler: (id) => {
        return {
          code: `export default globalThis.${id.slice(WASM_ID_PREFIX.length)};\n`,
          moduleType: 'js',
        };
      },
    },
  };
}

/**
 * `@opentelemetry/api` falls back to Next.js's own copy, as Next.js falls back to it.
 *
 * And the other way: where the app has its own, Next.js's copy is never what its code reads. The
 * tracer and the instrumentation extension take it only when requiring the app's throws, which a
 * package bundled into the Function does not; the one other require of it, the page runtime's from
 * 16.4, keeps nothing of what it returns. So it resolves to the app's own as well, and the Function
 * carries one copy of the API where it carried two (26 KB).
 *
 * The app's own is found as Next.js's modules find it, from Next.js's package, whoever asks for
 * Next.js's copy. The copies Turbopack bundled into the chunks become requires of it
 * (`otel-chunks.ts`), which ask from the build's output: a project that has the API only as
 * Next.js's peer dependency, where a strict install leaves it, has none there to find, and the
 * tracer in those chunks was compiled against the one Next.js finds.
 */
export function vendoredOtelPlugin(
  onFallback?: (specifier: string) => void,
  onShared?: (specifier: string) => void,
): Plugin {
  return {
    name: 'arkor-vendored-otel',
    resolveId: {
      filter: { id: /^(?:@opentelemetry\/api|next\/dist\/compiled\/@opentelemetry\/api)$/u },
      async handler(source, importer, options) {
        if (source === VENDORED_OTEL_API) {
          // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
          const vendored = await this.resolve(VENDORED_OTEL_API, importer, {
            ...options,
            skipSelf: true,
          });
          if (vendored === null) {
            return null;
          }
          // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
          const own = await this.resolve(OTEL_API, vendored.id, { ...options, skipSelf: true });
          if (own === null) {
            return vendored;
          }
          onShared?.(VENDORED_OTEL_API);
          return own;
        }
        // The app's own copy, when it installed one: preferred, as Next.js prefers it. Asked
        // of every plugin but this one, so that asking does not come back here.
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
        const own = await this.resolve(source, importer, { ...options, skipSelf: true });
        if (own !== null) {
          return own;
        }
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
        const vendored = await this.resolve(VENDORED_OTEL_API, importer, {
          ...options,
          skipSelf: true,
        });
        // Nothing to fall back to either: let Rolldown report the import it could not resolve
        // rather than replace one unresolved specifier with another.
        if (vendored === null) {
          return null;
        }
        onFallback?.(OTEL_API);
        return vendored;
      },
    },
  };
}

/** How Next.js names a module holding a React context its renderers share with the application. */
const SHARED_RUNTIME = '.shared-runtime';
/** Where Next.js's require hook sends each of them: the Pages Router runtime's own copy. */
const VENDORED_CONTEXTS = 'next/dist/server/route-modules/pages/vendored/contexts/';
/** A module of Next.js's own that holds one, where a request for it resolves as it is. */
const NEXT_SHARED_RUNTIME =
  /[/\\]next[/\\]dist[/\\](?:esm[/\\])?shared[/\\]lib[/\\][^/\\]+\.shared-runtime\.js$/u;

/**
 * A module holding one of the contexts Next.js's renderers share with the application —
 * `*.shared-runtime`, the image config's among them — is the copy the Pages Router's runtime holds,
 * whichever module asks for it, as on Next.js's own server.
 *
 * That server installs a require hook ahead of any handler (`server/require-hook.ts`, which an
 * adapter's Node.js entries load through `next/setup-node-env`): each such `require` is sent to the
 * runtime's copy (`server/route-modules/pages/vendored/contexts/<name>`), so that a package left to
 * Node — one of `serverExternalPackages` — that renders `next/image` reads the context the renderer
 * provides, and not a second copy of it that nothing provides. The chunks Turbopack writes never ask
 * for one; they were resolved as Turbopack built them. What asks is a module of `node_modules` the
 * bundle reached as Node would have, which is what the hook is for. Without this, such an image was
 * sized as though the application had no `images` config (`next-image-new/image-from-node-modules`).
 *
 * A name the runtime has no copy of fails the build, as the hook's `require` would fail the render:
 * resolved the usual way instead, it would be the second copy of the context this is here to keep
 * out, and nothing would say so.
 *
 * Only a request that resolves to one of Next.js's own (`shared/lib/*.shared-runtime.js`) is sent:
 * the hook reads the name alone, and would send a package's own `./x.shared-runtime` to the runtime
 * as well, but a module of that name that is not Next.js's holds no context the runtime has.
 */
export function sharedRuntimePlugin(): Plugin {
  return {
    name: 'arkor-shared-runtime',
    resolveId: {
      filter: { id: /\.shared-runtime$/u },
      async handler(source, importer, options) {
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
        const own = await this.resolve(source, importer, { ...options, skipSelf: true });
        if (own === null || !NEXT_SHARED_RUNTIME.test(own.id)) {
          return own;
        }
        // As the hook asks for it: by name, from the module that asked.
        const runtimeCopy = `${VENDORED_CONTEXTS}${path.posix.basename(source, SHARED_RUNTIME)}`;
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
        const resolved = await this.resolve(runtimeCopy, importer, { ...options, skipSelf: true });
        if (resolved === null) {
          throw new Error(
            `@stayingupwind/adapter: ${importer ?? 'a module'} requires ${source}, which Next.js's require hook sends to ${runtimeCopy}, and there is no such module; this Next.js version is not supported`,
          );
        }
        return resolved;
      },
    },
  };
}

/** The requests Next.js's require hook answers with the `styled-jsx` Next.js depends on. */
const STYLED_JSX = /^styled-jsx(?:\/style(?:\.js)?)?$/u;

/**
 * `styled-jsx` as Next.js's server resolves it: the copy Next.js depends on, whatever the
 * application installed or did not (`defaultOverrides` in `server/require-hook.ts`, which an
 * adapter's Node.js entries load through `next/setup-node-env`) — so that the style registry a page
 * writes its styles into is the one Next.js's renderer reads them out of.
 *
 * The server chunks leave `styled-jsx/style.js` to Node, and an application whose package manager
 * does not hoist Next.js's dependencies — pnpm's — has none of its own to resolve it to: the build was
 * refused (`styled-jsx/style.js is imported but not known to be provided by the deployment runtime`,
 * `styled-jsx-dynamic`). The three names the hook answers are resolved from the Next.js the project
 * builds with, as the hook resolves them from its own package — not from the module that asked,
 * which under pnpm may be a package that sees no Next.js, or another copy, and a `styled-jsx` of its
 * own. Any other request of `styled-jsx`'s is left as it is.
 */
export function styledJsxPlugin(projectDir: string): Plugin {
  // A file of the project's, for Next.js to be resolved from where the project resolves it.
  const fromProject = path.join(projectDir, 'package.json');
  return {
    name: 'arkor-styled-jsx',
    resolveId: {
      filter: { id: STYLED_JSX },
      async handler(source, _importer, options) {
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
        const next = await this.resolve('next/package.json', fromProject, {
          ...options,
          skipSelf: true,
        });
        if (next === null) {
          return null;
        }
        // The hook sends `styled-jsx/style.js` where `styled-jsx/style` resolves.
        const target = source === 'styled-jsx' ? source : 'styled-jsx/style';
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- the plugin API hands the context as `this`
        return this.resolve(target, next.id, { ...options, skipSelf: true });
      },
    },
  };
}
