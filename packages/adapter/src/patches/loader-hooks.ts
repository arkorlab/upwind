import { RAW_BODY_MODULE, RAW_BODY_SOURCE } from './raw-body.ts';

/**
 * Modules a Function has no use for, or cannot load, resolved to a module of the adapter's rather
 * than bundled.
 *
 * `require-in-the-middle` and `import-in-the-middle` hook Node's module loader; Sentry's
 * OpenTelemetry instrumentation registers them. A Function has no module loader to hook, so they
 * resolve to a module that hooks nothing. Turbopack may suffix an externalised package with a
 * hash.
 *
 * A module that hooks nothing, and not an empty one: `new Hook(...)` is how a hook is registered,
 * which an empty module makes a `TypeError`. It is thrown where Next.js loads the instrumentation
 * hook, so every request the deployment serves is a 500 — as one configured with a Sentry DSN
 * was, since that is what makes its Node SDK install the instrumentation.
 *
 * `critters` is required by the Pages Router runtime for `experimental.optimizeCss`, which
 * inlines critical CSS from the built stylesheets on disk: an app that turns it on is refused at
 * the first render rather than at the bundle, in so many words.
 *
 * `next/dist/compiled/raw-body` cannot be loaded by workerd (see `raw-body.ts`); the Pages
 * Router's API body parser gets a copy that reads the stream the same way.
 *
 * `node:process` was not found by workerd's `require` when this was written, although its `import`
 * found it: a CommonJS module asking for it was told there is no such module. The global is that
 * very module (`import process from 'node:process'` is `globalThis.process`), and the bundle,
 * CommonJS, is handed the global. OpenTelemetry's Node.js SDK requires it, and an application whose
 * instrumentation started one answered every render with a 500 (`cache-components-allow-otel-spans`).
 *
 * The `require` that `createRequire` hands out is workerd's as well, and did not find it either.
 * A package compiled to an ES module may load its built-ins through one at run time, where no
 * bundler sees the name: esbuild's output calls whatever `require` is in scope, and a package that
 * runs on Node.js puts one there with `createRequire(import.meta.url)`. `@vercel/otel`'s Node.js
 * build loads `process` that way while it is evaluated, so the instrumentation hook that registers
 * it threw as it loaded, and every request that reached the Function was a 500
 * (`otel-middleware-trace`). So `node:module` is workerd's own with that one function replaced:
 * the `require` it makes answers `node:process` with the global, as above, and every other name
 * as workerd's does.
 *
 * workerd finds it both ways now, under the Function's compatibility date and flags. The suite loads
 * a bundle with these stubs and one without in it, and the `require` each makes hands out the global
 * (`loader-hooks.test.ts`); an `import` of it is loaded there by a linked ES module
 * (`linked-process-audit.test.ts`). With the stubs, what the bundle is handed does not rest on
 * that. The linked ES modules are bundled without them, and do rest on it (`LINKED_ESM_BUILTINS` in
 * `dependencies.ts`).
 *
 * Two modules Next.js ships are carried for code that cannot run in a Function, and resolve to a
 * module that says so if it is ever loaded:
 *
 * - `next/dist/compiled/ws`, a WebSocket client, is what Next.js puts on the global where the
 *   runtime has none (`server/node-environment-baseline.js`), and is required only from that
 *   getter. workerd has a `WebSocket` of its own, so the getter is never installed. 42 KB of every
 *   Function.
 * - `next/dist/compiled/jsonwebtoken` (`next/dist/compiled/fast-jwt` from Next.js 16.4.4) verifies
 *   the preview data the Pages Router's `res.setPreviewData` signs into a cookie, and is required
 *   only from inside the `try` that reads that cookie back (`tryGetPreviewData`, in each compiled
 *   server runtime): a failure to load it is that `try`'s failure, which reads as preview data that
 *   does not verify. A build with no Pages Router route has nothing that sets the cookie, and a
 *   cookie that names this build's preview mode but carries a token it did not sign verifies as
 *   nothing either way — so for such a build alone (`stubPlugin`'s `previewData`) it is not
 *   carried. 113 KB of every such Function, 131 KB with fast-jwt.
 */

const LOADER_HOOKS = /^(?:require-in-the-middle|import-in-the-middle)(?:-[0-9a-f]+)?$/u;
const OPTIONAL_MODULES = /^critters$/u;
const PROCESS_MODULE = /^(?:node:)?process$/u;
const PROCESS_SOURCE = 'module.exports = globalThis.process;';
/** `node:module`, under either spelling; `stubPlugin` gives both one module, as Node.js does. */
export const NODE_MODULE_MODULE = /^(?:node:)?module$/u;
/**
 * workerd's `node:module` behind a proxy that answers only `createRequire` with a function of its
 * own. The `require` that function makes answers `node:process` with the global, hands every other
 * name to the one workerd's `createRequire` made, and reads that one's properties as its own. Every
 * other property of the module is read and written through to workerd's — `_resolveFilename` too,
 * which Next.js's require hook replaces — and the stub's own require of `node:module` is workerd's,
 * since a stub's requires are never stubbed (`stubPlugin`).
 */
const NODE_MODULE_SOURCE = `const builtin = require("node:module");
const PROCESS = ${String(PROCESS_MODULE)};
function createRequire(from) {
  const required = builtin.createRequire(from);
  return Object.setPrototypeOf(function requireFrom(id) {
    return PROCESS.test(id) ? globalThis.process : required(id);
  }, required);
}
module.exports = new Proxy(builtin, {
  get(target, key, receiver) {
    return key === "createRequire" ? createRequire : Reflect.get(target, key, receiver);
  },
});
`;
/** Next.js's own name for the package, or the hashed one Turbopack may give an external of it. */
const WEBSOCKET_MODULE = /^next(?:-[0-9a-f]+)?\/dist\/compiled\/ws$/u;
const WEBSOCKET_SOURCE =
  'throw new Error("next/dist/compiled/ws is not in this Function: workerd has a WebSocket of its own, and Next.js loads this one only where there is none");';
/** As `WEBSOCKET_MODULE`, of the library that verifies a Pages Router preview-data cookie. */
export const PREVIEW_DATA_MODULE =
  /^next(?:-[0-9a-f]+)?\/dist\/compiled\/(?<library>jsonwebtoken|fast-jwt)$/u;
function previewDataSource(library: string | undefined): string {
  return `throw new Error("next/dist/compiled/${library} is not in this Function: the build has no Pages Router route to set preview data, so none verifies");`;
}

/**
 * What 16.6 puts in place of the global `Response` under Node.js, from its canary 35
 * (`server/node-environment.js`): one that makes no undici stream until its body is asked for. It reads
 * the accessors of `Response.prototype` as it loads, `body` among them, which workerd has on the
 * prototype above: loading it failed every request. workerd's own `Response` makes no undici stream.
 */
const FAST_RESPONSE_MODULE =
  /^next(?:-[0-9a-f]+)?\/dist\/server\/node-environment-extensions\/fast-response\.external(?:\.js)?$/u;

/**
 * What both packages export: the `Hook` constructor itself, named as well, with the rest of
 * `import-in-the-middle`'s surface beside it. A hook that registers nothing has nothing to
 * unregister, and the channel a loader would answer on carries no messages to wait for.
 */
const STUB_SOURCE = `function Hook() {}
Hook.prototype.unhook = function () {};
function addHook() {}
function removeHook() {}
function createAddHookMessageChannel() {
  return {
    registerOptions: { data: { include: [] }, transferList: [] },
    addHookMessagePort: undefined,
    waitForAllMessagesAcknowledged: function () { return Promise.resolve(); },
  };
}
module.exports = Hook;
module.exports.Hook = Hook;
module.exports.addHook = addHook;
module.exports.removeHook = removeHook;
module.exports.createAddHookMessageChannel = createAddHookMessageChannel;
`;
const UNSUPPORTED_SOURCE =
  'module.exports = class Critters { constructor() { throw new Error("experimental.optimizeCss is not supported on this platform"); } };';

/**
 * `node:vm`, for the Workflow SDK's runtime and nothing else.
 *
 * The SDK imports it for the engine it replays a workflow on by default, and runs every workflow on
 * its QuickJS engine here instead (`WORKFLOW_VM=quickjs`, which the runtime sets): what it imported
 * is never called. workerd's own module would answer a call with `ERR_METHOD_NOT_IMPLEMENTED`; this
 * one says why. The build still tells of anything else that imports `node:vm`, which is the audit's
 * point (`FORBIDDEN_IN_APP`): the stub is given to the server modules of the workflow Function
 * (`workflow.ts`), and to those of another where the SDK alone imports it (`workflow-vm.ts`). It has
 * no `runInNewContext`, the one name the audit refuses wherever code spells it, since the SDK calls
 * none and the audit would refuse the stub itself.
 */
export const NODE_VM_MODULE = /^(?:node:)?vm$/u;
export const NODE_VM_SOURCE = `function unavailable(name) {
  return function () {
    throw new Error("node:vm." + name + " cannot run on workerd, which evaluates no code at run time; the Workflow SDK's workflows run on its QuickJS engine (WORKFLOW_VM=quickjs)");
  };
}
class Script {
  constructor() {
    unavailable("Script")();
  }
}
module.exports = {
  Script,
  compileFunction: unavailable("compileFunction"),
  createContext: unavailable("createContext"),
  isContext: function () { return false; },
  measureMemory: unavailable("measureMemory"),
  runInContext: unavailable("runInContext"),
  runInThisContext: unavailable("runInThisContext"),
  constants: {},
};
`;

export function isStubbedModule(specifier: string): boolean {
  return (
    LOADER_HOOKS.test(specifier) ||
    OPTIONAL_MODULES.test(specifier) ||
    RAW_BODY_MODULE.test(specifier) ||
    PROCESS_MODULE.test(specifier) ||
    NODE_MODULE_MODULE.test(specifier) ||
    WEBSOCKET_MODULE.test(specifier) ||
    FAST_RESPONSE_MODULE.test(specifier)
  );
}

/** What stands in for a module: nothing, a refusal, the adapter's own copy, or the global. */
export function stubSourceFor(specifier: string): string {
  if (RAW_BODY_MODULE.test(specifier)) {
    return RAW_BODY_SOURCE;
  }
  if (WEBSOCKET_MODULE.test(specifier)) {
    return WEBSOCKET_SOURCE;
  }
  if (FAST_RESPONSE_MODULE.test(specifier)) {
    return 'module.exports = {};';
  }
  // Resolved here for a build without the Pages Router alone (`stubPlugin`), which is why
  // `isStubbedModule` says no to it.
  const previewData = PREVIEW_DATA_MODULE.exec(specifier);
  if (previewData !== null) {
    return previewDataSource(previewData.groups?.['library']);
  }
  // Resolved here where the Workflow SDK's runtime is (`stubPlugin`), which is why `isStubbedModule`
  // says no to it.
  if (NODE_VM_MODULE.test(specifier)) {
    return NODE_VM_SOURCE;
  }
  if (PROCESS_MODULE.test(specifier)) {
    return PROCESS_SOURCE;
  }
  if (NODE_MODULE_MODULE.test(specifier)) {
    return NODE_MODULE_SOURCE;
  }
  return OPTIONAL_MODULES.test(specifier) ? UNSUPPORTED_SOURCE : STUB_SOURCE;
}
