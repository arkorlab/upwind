/**
 * Where Next.js keeps the listener that logs a rejection nothing handled
 * (`process-error-handlers.js`): it adds one only where the one kept here is not listening already.
 */
const REJECTION_LISTENER = Symbol.for('next.unhandledRejectionListener');

function uncaught(error: unknown): void {
  console.error('upwind: uncaught exception', error);
}

function unhandled(reason: unknown): void {
  console.error('upwind: unhandled rejection', reason);
}

/**
 * Log what fails outside of any request — an exception out of a timer, a stream's `error` nobody
 * listens for, a rejection nothing handles — and go on serving. Node.js ends the process for either,
 * and every answer in progress with it.
 *
 * `next start` listens for both from before its first request (`router-server.js`), which is not run
 * here. Next.js's own listeners come only with the first route that is loaded
 * (`route-modules/route-module.js`): a server that had answered with files, rewrites and its
 * middleware alone had none, and an application's one failing stream ended it.
 */
export function logUncaughtErrors(): void {
  process.on('uncaughtException', uncaught);
  // Kept where Next.js looks for its own, so that it adds none and a rejection is logged once.
  Reflect.set(globalThis, REJECTION_LISTENER, unhandled);
  process.on('unhandledRejection', unhandled);
}
