import type { AddressInfo } from 'node:net';

/** The addresses that say every interface, where a server is asked at the loopback of their family. */
const LOOPBACK_OF: ReadonlyMap<string, string> = new Map([
  ['0.0.0.0', '127.0.0.1'],
  ['::', '::1'],
]);

function urlOf(address: string, port: number): string {
  const host = address.includes(':') ? `[${address}]` : address;
  return `http://${host}:${String(port)}`;
}

/**
 * The one origin an unbuilt GET may use for its shared render. The listener's
 * actual port is available only after listen, especially with PORT=0.
 */
export function renderOrigin(address: AddressInfo, publicOrigin?: URL): string {
  if (publicOrigin !== undefined) return publicOrigin.origin;
  const own = urlOf(LOOPBACK_OF.get(address.address) ?? address.address, address.port);
  return URL.parse(own)?.origin ?? own;
}

/**
 * The server's own address once it listens: the URL it says it serves on, and the port it bound
 * written back to `PORT`, as `next start` writes it (`server/lib/start-server.js`). Asked for port
 * `0`, as `upwind start --port 0` asks, the system picks one; and the application's code that reads
 * `process.env.PORT` to reach its own server — `http://localhost:${process.env.PORT}`, a common way to
 * fetch one's own route during a render — would otherwise read the `0` it was started with, and fetch
 * nothing. A port asked for by number is written back as it was.
 *
 * `__NEXT_PRIVATE_ORIGIN`, which `next start` writes beside it, is written where the server was given
 * no public origin (`UPWIND_NODE_ORIGIN`). The one reader the server runs, the Server Actions handler,
 * asks it for the page an action redirects to and for an action another page holds, and falls back to
 * the request's own `initURL` — which, with no origin given, is the `Host` the client sent. That is
 * whatever host the client names, and those requests carry what only the application may read: the
 * preview mode id among it, where the action invalidated something (GHSA-fr5h-rqp8-mj6g is the same
 * fault in Next.js's own server). With an origin given, `initURL` is on that origin, and the loopback
 * address in its place would send them past whatever the server is published behind.
 */
export function listeningOn(
  address: AddressInfo,
  env: Record<string, string | undefined>,
  publicOrigin?: URL,
): string {
  env['PORT'] = String(address.port);
  if (publicOrigin === undefined) env['__NEXT_PRIVATE_ORIGIN'] = renderOrigin(address);
  return urlOf(address.address, address.port);
}

/**
 * The longest keep-alive timeout Node.js can keep: it arms an idle socket's timer at the timeout
 * plus its 1 s buffer (`keepAliveTimeoutBuffer`), and a timer past 2147483647 ms is clamped, with a
 * `TimeoutOverflowWarning` on every answer.
 */
const MAX_TIMER_MS = 2_147_483_647;
const KEEP_ALIVE_BUFFER_MS = 1000;
const MAX_KEEP_ALIVE_TIMEOUT_MS = MAX_TIMER_MS - KEEP_ALIVE_BUFFER_MS;

/**
 * How long the server keeps an idle connection open after its last answer, in milliseconds
 * (`UPWIND_NODE_KEEP_ALIVE_TIMEOUT`, which `upwind start --keepAliveTimeout` sets, as
 * `next start --keepAliveTimeout` sets its own). Unset, Node.js's own default stands. A client that
 * reuses a pooled connection just as the server closes it gets `ECONNRESET`, so a server behind a
 * proxy that keeps connections longer may want this above the proxy's idle timeout.
 */
export function keepAliveTimeoutOf(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined;
  const timeout = /^\d+$/u.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > MAX_KEEP_ALIVE_TIMEOUT_MS)
    throw new Error(
      'UPWIND_NODE_KEEP_ALIVE_TIMEOUT must be a whole number of milliseconds from 1 to 2147482647',
    );
  return timeout;
}
