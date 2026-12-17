/**
 * An application's own say in what a host's error reporter reports: an exception it caught, the
 * labels to file it under, and which errors it expects.
 *
 * Nothing here reports anything. A host that reports errors installs a reporter on `globalThis`, at
 * `Symbol.for('@stayingupwind/errors/captureException/v1')`, and reads the application's filter from
 * `Symbol.for('@stayingupwind/errors/filter/v1')` before each report it makes. Both slots are read or
 * written when a function here is called and never when this module is imported, which is what
 * makes it safe to import while a server renders; and neither function throws. Without a reporter
 * nothing is reported and no filter is asked, which is how it is under `upwind dev` and in a
 * deployment made by `upwind deploy`: neither installs one.
 *
 * Nothing here reads a context or checks a tag either. That is the reporter's, inside its own guard,
 * so that what this module adds to a Client Component's bundle stays these few lines.
 */

/** Where a host installs its reporter. The second argument is additive, so the name keeps `v1`. */
const REPORTER_KEY = '@stayingupwind/errors/captureException/v1';

/** Where the host's reporter reads the application's filter, each time it is about to report. */
const FILTER_KEY = '@stayingupwind/errors/filter/v1';

/** Labels an application files a reported exception under. */
export type ErrorTags = Readonly<Record<string, string>>;

/** What an application says of an exception it reports itself. */
export interface CaptureContext {
  /**
   * At most 16; a key is 1 to 32 characters of `A-Z a-z 0-9 _ . : -`; a value is a string of at
   * most 200 characters. The host leaves out a tag outside these limits, never shortens one, and
   * reports the exception all the same. Labels, not data: no secret, nothing a visitor typed.
   */
  readonly tags?: ErrorTags | undefined;
}

/** What the host says of a report it is about to make. */
export interface ErrorReportHint {
  /** `true` for a value passed to `captureException`; `false` for one the host observed itself. */
  readonly handled: boolean;
}

/**
 * Whether the host reports `error`. `false` keeps it from being reported; any other answer, a
 * throw or a rejection reports it. May answer a promise: the host holds no response for it.
 */
export type ErrorFilter = (
  error: unknown,
  hint: ErrorReportHint,
) => boolean | undefined | PromiseLike<boolean | undefined>;

/** Pass a caught exception to the host's error reporter, with what the application says of it. */
export function captureException(error: unknown, context?: CaptureContext): void {
  try {
    const report = (
      globalThis as Record<symbol, ((error: unknown, context?: CaptureContext) => void) | undefined>
    )[Symbol.for(REPORTER_KEY)];
    if (typeof report !== 'function') return;
    // No context is one argument, as it always was; a context is passed as it was given and never
    // read here, so a getter or a proxy in it is the reporter's to read inside its own guard.
    if (context === undefined) report(error);
    else report(error, context);
  } catch {
    // A failure to report must leave the application's error handling in control.
  }
}

/**
 * Tell the host which errors are expected. Asked before every report the host makes in the
 * runtime this was called in: a browser's uncaught errors and rejections, a server's request
 * errors, and values passed to `captureException`. One filter per runtime: a later call replaces
 * it, and `undefined` — or anything else that is not a function — removes it. Without a host
 * reporter nothing calls it.
 */
export function setErrorFilter(filter: ErrorFilter | undefined): void {
  try {
    // Written over rather than deleted, so a slot a host defined as an accessor sees the change and
    // one it defined without `configurable` can still be cleared. `Reflect.set` answers `false` for
    // a slot that is not writable, and a setter that throws is caught below.
    Reflect.set(
      globalThis,
      Symbol.for(FILTER_KEY),
      typeof filter === 'function' ? filter : undefined,
    );
  } catch {
    // A global that refuses the write keeps the filter it held, and the host reports as it did.
  }
}
