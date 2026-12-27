import type { Plugin } from 'rolldown';

/**
 * Globals Rolldown takes for pure although they throw on an ordinary argument: a malformed escape or
 * a lone surrogate for the URI functions, a code point out of range for `String.fromCodePoint`. It
 * drops a call to one whose result nothing reads, in a `try` block too, so a check that works by the
 * throw passes everything: `try { decodeURIComponent(path); return true } catch { return false }`
 * becomes `return true`. Every bundle the adapter makes, the application's code as the runtime's,
 * defines each of them as a property of the global object instead, read when the call is made: a
 * property read, which Rolldown keeps, and the call with it.
 *
 * The global object is a binding of the bundle's own, injected from a module the adapter provides
 * (`GLOBAL_OBJECT`), not `globalThis` as the module in hand reads it: a module that binds a
 * `globalThis` of its own is left as it reads. Read at the call, a global a module replaces is the
 * one called, and the function is the global's own (`decodeURIComponent === globalThis.decodeURIComponent`).
 * The URI functions are called unbound (`(0, upwindGlobal.decodeURI)(…)`), as their bare names are, so a
 * replacement is not handed the global object as `this`; `String.fromCodePoint` was a method call
 * already. Rolldown defines before it injects, so the name the definitions spell is the one
 * injected; a module would have to bind that name itself to read anything else.
 *
 * The globals that only coerce their arguments (`parseInt`, `Math.*`, `String.fromCharCode`) stay
 * as they are: they throw on a Symbol or a BigInt alone, which the minifier assumes they are not
 * handed.
 */
const GLOBAL_BINDING = '__upwindGlobalObject';

const GLOBAL_MODULE = '\0upwind:global-object';

/**
 * The global object's binding, which is the name every call site spells, as the bundle keeps names:
 * one no module's own code uses, which Rolldown would otherwise rename where they meet. (Named `g`,
 * it renamed the `g` of Turbopack's edge runtime to `g$24`, a loader the audit no longer knew.)
 */
export const GLOBAL_NAME = 'upwindGlobal';

/** For `transform.define`: each throwing global, as a property of the global object at `binding`. */
export function throwingGlobals(binding: string): Readonly<Record<string, string>> {
  return {
    decodeURI: `(0, ${binding}.decodeURI)`,
    decodeURIComponent: `(0, ${binding}.decodeURIComponent)`,
    encodeURI: `(0, ${binding}.encodeURI)`,
    encodeURIComponent: `(0, ${binding}.encodeURIComponent)`,
    'String.fromCodePoint': `${binding}.String.fromCodePoint`,
  };
}

/** The same, at the binding `GLOBAL_OBJECT` injects. */
export const THROWING_GLOBALS = throwingGlobals(GLOBAL_BINDING);

/** For `transform.inject`: the global object those definitions read the globals off. */
export const GLOBAL_OBJECT: Readonly<Record<string, [string, string]>> = {
  [GLOBAL_BINDING]: [GLOBAL_MODULE, GLOBAL_NAME],
};

/** The module the global object is injected from; first among a bundle's plugins. */
export function globalObjectPlugin(): Plugin {
  return {
    name: 'upwind-global-object',
    resolveId: (source) => (source === GLOBAL_MODULE ? source : null),
    load: (id) => (id === GLOBAL_MODULE ? `export const ${GLOBAL_NAME} = globalThis;` : null),
  };
}
