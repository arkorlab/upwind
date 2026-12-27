import { WORKING_DIRECTORY } from '../working-directory.ts';

/**
 * Evaluated before any Next.js module: `async-local-storage.js` reads the global once, at module
 * evaluation, and settles for a fake that throws when it is absent. Before the application's as well,
 * which may resolve a path as it is loaded.
 */
export const FUNCTION_BANNER = `globalThis.AsyncLocalStorage ??= require('node:async_hooks').AsyncLocalStorage;
${WORKING_DIRECTORY}`;
