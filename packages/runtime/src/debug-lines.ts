import { env } from 'node:process';
import util, { type DebugLogger, type DebugLoggerFunction } from 'node:util';

/**
 * The lines packages write for whoever debugs them, with `util.debuglog`. Node.js prints those of
 * the packages `NODE_DEBUG` names, and workerd prints them all. `readable-stream`, which packages
 * that make spreadsheets and archives are built on, then wrote every chunk of a file into the
 * application's logs, and `needle` the headers of every request, `Authorization` among them.
 *
 * Read by an application's modules as they are evaluated, off the object `require('util')` gives.
 */

type Debuglog = typeof util.debuglog;
type Hand = (write: DebugLoggerFunction) => void;

/** As Node.js reads the variable: `needle,http*`, in any case. */
function isNamed(section: string): boolean {
  const names = env['NODE_DEBUG'] ?? '';
  if (names === '') return false;
  const pattern = names
    .replaceAll(/[|\\{}()[\]^$+?.]/gu, String.raw`\$&`)
    .replaceAll('*', '.*')
    .replaceAll(',', '|');
  // eslint-disable-next-line security/detect-non-literal-regexp -- names out of the application's own environment, escaped above
  return new RegExp(`^(?:${pattern})$`, 'iu').test(section);
}

function silent(): void {
  // What a package writes to where nobody reads it.
}

/** Hands over what to write with at the first line, as `util.debuglog` does. */
function silently(hand: Hand | undefined): DebugLoggerFunction {
  let write = (): void => {
    write = silent;
    hand?.(silent);
  };
  return () => {
    write();
  };
}

/** Decides at the first line, or the first look at `enabled`, as Node.js does. */
function namedLines(debuglog: Debuglog): Debuglog {
  return (section, hand) => {
    let named: boolean | undefined;
    const isEnabled = (): boolean => (named ??= isNamed(section));
    let write: DebugLoggerFunction = (...line) => {
      write = isEnabled() ? debuglog(section, hand) : silently(hand);
      write(...line);
    };
    const lines: DebugLoggerFunction = (...line) => {
      write(...line);
    };
    return Object.defineProperty(lines, 'enabled', {
      get: isEnabled,
      configurable: true,
      enumerable: true,
    }) as DebugLogger;
  };
}

/** Keeps the debug lines of packages out of the logs, unless `NODE_DEBUG` names them. */
export function installDebugLines(): void {
  const debuglog = namedLines(util.debuglog);
  Object.assign(util, { debuglog, debug: debuglog });
}
