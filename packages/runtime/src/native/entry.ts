import type { InvokeInput } from '../invocation.ts';
import { createNodeBridge, NodeBridgeError } from './bridge.ts';
import { HEADERS_TIMEOUT_ENV, nativeBridgeOptions } from './options.ts';

export { changesSomething } from '../invocation.ts';
export type { FailureAnswer, InvokeInput, Run } from '../invocation.ts';

// A build can resolve the runtime's node-bridge import to this module. Importing it performs no
// I/O and patches no globals. The host must still supply native bootstrap, paths and resources.
const HTTP_UNAVAILABLE = 503;
const HTTP_GATEWAY_TIMEOUT = 504;
const bridge = createNodeBridge(nativeBridgeOptions(process.env));

/** Nothing else says which route it was: its handler has not failed, and may still answer nobody. */
function warnOfDeadline({ method, url }: Request): void {
  // eslint-disable-next-line no-console
  console.warn(
    JSON.stringify({
      level: 'warn',
      msg: `next-runtime: no response headers within ${HEADERS_TIMEOUT_ENV}; answered 504`,
      method,
      pathname: new URL(url).pathname,
    }),
  );
}

export async function invokeNodeHandler(input: InvokeInput): Promise<Response> {
  try {
    return await bridge.invokeNodeHandler(input);
  } catch (error) {
    // The shared Function entry treats unexpected failures as 500. Expected native admission and
    // deadline failures have their own status, composed before that catch sees them.
    if (!(error instanceof NodeBridgeError)) throw error;
    const timeout = error.code === 'headers-timeout';
    if (timeout) warnOfDeadline(input.request);
    return new Response(timeout ? 'Gateway Timeout' : 'Service Unavailable', {
      status: timeout ? HTTP_GATEWAY_TIMEOUT : HTTP_UNAVAILABLE,
      headers: {
        'cache-control': 'private, no-store',
        'content-type': 'text/plain; charset=utf-8',
      },
    });
  }
}

export function closeNodeBridge(timeoutMs?: number): Promise<boolean> {
  return bridge.close(timeoutMs);
}
