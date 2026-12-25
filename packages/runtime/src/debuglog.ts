import process from 'node:process';
import util from 'node:util';

/**
 * `util.debuglog()` as Node.js has it: a section says nothing unless `NODE_DEBUG` names it.
 *
 * workerd has every section say everything (`we'll just always enable debuglog on the requested
 * sets`), so what a package says for whoever debugs it lands in an application's log, and is put
 * into words on every call whether or not anyone reads it. `readable-stream` 2 and 3, which
 * `winston`, `jszip` and many more read and write through, print some eight lines around each chunk
 * and the chunk itself; `undici` prints five for a request.
 *
 * It is replaced on the object `require('node:util')` gives, which is also the module's default
 * export: what is bundled into a Function reads it there. A module workerd links as it is, and that
 * imports `debuglog` by name, keeps workerd's.
 */

type Debuglog = typeof util.debuglog;

/** What Node.js gives special meaning to in none of a section's names but `*`. */
const LITERAL = /[$()+.?[\\\]^{|}]/gu;

/**
 * Whether `names`, as `NODE_DEBUG` holds them, has `section` among them: apart by commas, `*` for
 * any run of characters, in either case. As Node.js reads it, a space is part of a name.
 */
export function namesSection(names: string | undefined, section: string): boolean {
  if (names === undefined || names === '') return false;
  return names.split(',').some((name) => {
    const pattern = name.replaceAll(LITERAL, String.raw`\$&`).replaceAll('*', '.*');
    // eslint-disable-next-line security/detect-non-literal-regexp -- a name the deployment sets, escaped above.
    return new RegExp(`^${pattern}$`, 'iu').test(section);
  });
}

/** What a section is that nobody asked to hear, as Node.js has it: a function that does nothing. */
function silent(): void {
  // Nothing is said, and nothing is put into words for it.
}

/**
 * A `debuglog` that hands a section to `native` once `names()` has it, and is silent for any other.
 * Which of the two is settled where the section is first used or asked whether it is enabled, as
 * Node.js settles it, so a module that makes its logger as it is evaluated costs nothing.
 */
export function debuglogFor(native: Debuglog, names: () => string | undefined): Debuglog {
  return function debuglog(section, callback) {
    type Logger = ReturnType<Debuglog>;
    let chosen: Logger | typeof silent | undefined;
    const choose = (): Logger | typeof silent => {
      if (chosen === undefined) {
        chosen = namesSection(names(), section) ? native(section, callback) : silent;
        // Node.js hands the caller what it may call from now on, without this in between.
        if (chosen === silent) callback?.(silent);
      }
      return chosen;
    };
    const logger = (message: string, ...parameters: unknown[]): void => {
      choose()(message, ...parameters);
    };
    Reflect.defineProperty(logger, 'enabled', {
      get: () => choose() !== silent,
      configurable: true,
      enumerable: true,
    });
    return logger as Logger;
  };
}

export function installDebuglog(): void {
  const native = Object.getOwnPropertyDescriptor(util, 'debuglog');
  if (typeof native?.value !== 'function') return;
  const value = debuglogFor(native.value as Debuglog, () => process.env['NODE_DEBUG']);
  // `util.debug` is another name of the same function.
  for (const name of ['debuglog', 'debug']) {
    if (Reflect.get(util, name) === native.value) {
      Reflect.defineProperty(util, name, { ...native, value });
    }
  }
}
