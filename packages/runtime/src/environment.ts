import { installActionRedirects } from './action-redirects.ts';
import { installBoundFunctions } from './bound-functions.ts';
import { installBuiltinArguments } from './builtin-arguments.ts';
import { installConnectingSockets } from './connecting-sockets.ts';
import { installDebuglog } from './debuglog.ts';
import { installFetchCacheModes } from './fetch-cache-mode.ts';
import { installFetchCacheWrites } from './fetch-cache-writes.ts';
import { installHeadersIterator } from './headers-iterator.ts';
import { installRandomSafeContext } from './random-safe-context.ts';
import { requestEntry } from './request-context.ts';
import { installResources } from './resources.ts';
import { installTaskScheduler } from './tasks.ts';
import { installTlsOptions } from './tls-options.ts';
import { installWorkflowSdk } from './workflow.ts';

/**
 * What the Function's environment must be before any of Next.js is evaluated: the scheduler its
 * prerenders' task boundaries run on (`tasks.ts`), the `fetch` its own will wrap, which takes off
 * a cache mode workerd would throw on (`fetch-cache-mode.ts`) and keeps the redirects Next.js
 * follows for a Server Action on the application's origin (`action-redirects.ts`), the hook its data
 * cache hands a write to (`fetch-cache-writes.ts`), the symbol the application's storage bindings
 * are read from, which its modules may look at as they are evaluated (`resources.ts`), the runner
 * Sentry's SDK reads its random values in, which a copy of it resolves at its first read
 * (`random-safe-context.ts`), the functions a module binds to an async context as it is evaluated,
 * for every request to call (`bound-functions.ts`), and, in a deployment that carries the Workflow
 * SDK, the engine its workflows run on (`workflow.ts`). Native Headers also keep Web IDL's
 * pair-iterator alias (`headers-iterator.ts`), Node.js's buffers and ciphers the arguments a call
 * may leave out (`builtin-arguments.ts`), `util.debuglog()` its silence for a section nobody asked
 * to hear (`debuglog.ts`), `tls.connect()` the client that offers HTTP/1.1 among its protocols
 * (`tls-options.ts`), and a socket its word at once when it is destroyed before it is connected
 * (`connecting-sockets.ts`). Imported first by `function.ts`, for its effect alone.
 */

installHeadersIterator();
installBuiltinArguments();
installDebuglog();
installTlsOptions();
installConnectingSockets();
installBoundFunctions(requestEntry);
installTaskScheduler();
installFetchCacheModes();
installActionRedirects();
installFetchCacheWrites();
installResources();
installRandomSafeContext();
// A build without the Workflow SDK is bundled with this `false`, and carries none of it.
if (__ARKOR_WORKFLOW_SDK__) {
  installWorkflowSdk();
}
