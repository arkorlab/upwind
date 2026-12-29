import { installActionRedirects } from './action-redirects.ts';
import { installBoundFunctions } from './bound-functions.ts';
import { installBuiltinArguments } from './builtin-arguments.ts';
import { installClientRequests } from './client-requests.ts';
import { installConnectingSockets } from './connecting-sockets.ts';
import { installDebugLines } from './debug-lines.ts';
import { installEmbeddedWasm } from './embedded-wasm.ts';
import { installEmptyFileInputs } from './empty-file-inputs.ts';
import { installEventHandlers } from './event-handlers.ts';
import { installFetchCacheModes } from './fetch-cache-mode.ts';
import { installFetchCacheWrites } from './fetch-cache-writes.ts';
import { installHeadersIterator } from './headers-iterator.ts';
import { installNamedHosts } from './named-hosts.ts';
import { installRandomSafeContext } from './random-safe-context.ts';
import { requestEntry } from './request-context.ts';
import { installResources } from './resources.ts';
import { installTaskScheduler } from './tasks.ts';
import { installTlsConnections } from './tls-connections.ts';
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
 * for every request to call (`bound-functions.ts`), the WebAssembly packages carry in their own code
 * (`embedded-wasm.ts`), what `node:http` tells of the requests the application makes with it
 * (`client-requests.ts`), the debug lines of its packages, which are to stay out of its logs
 * (`debug-lines.ts`), the arguments Node.js does without (`builtin-arguments.ts`), the connections
 * a driver gives up while they are made (`connecting-sockets.ts`), the host it connects to where it
 * has looked up the address itself (`named-hosts.ts`), the options it asks for an encrypted
 * connection with (`tls-connections.ts`), the event handlers of its classes (`event-handlers.ts`),
 * and, in a deployment that carries the Workflow SDK, the engine its workflows run on
 * (`workflow.ts`). Native Headers also keep Web IDL's pair-iterator alias (`headers-iterator.ts`),
 * and a form's file input left empty is a `File` (`empty-file-inputs.ts`).
 * Imported by `function.ts` for its effect alone, ahead of everything but the deployment's own
 * WebAssembly, which it hands out.
 */

// A production run, to whatever asks `process.env` as it runs. The expression `process.env.NODE_ENV`
// was replaced by its value when the application was built, but workerd fills `process.env` from the
// Function's bindings alone, and none of them says it. A package that reads it any other way — by a
// computed name, through an object of its own — would take the deployment for something else than
// production: Better Auth, which reads it once as it is evaluated, then runs with no rate limit and
// no `Secure` on its cookies, and signs with its published default key where the project set none.
// Set whatever a binding of that name says, as the native Node.js server sets it: `next start` is
// in production before it reads any `.env` file, so none there says otherwise either.
Reflect.set(process.env, 'NODE_ENV', 'production');

installHeadersIterator();
installBoundFunctions(requestEntry);
installTaskScheduler();
installFetchCacheModes();
installActionRedirects();
installFetchCacheWrites();
installResources();
installRandomSafeContext();
installEmptyFileInputs();
installEmbeddedWasm();
installClientRequests();
installDebugLines();
installBuiltinArguments();
installConnectingSockets();
installNamedHosts();
installTlsConnections();
installEventHandlers();
// A build without the Workflow SDK is bundled with this `false`, and carries none of it.
if (__ARKOR_WORKFLOW_SDK__) {
  installWorkflowSdk();
}
