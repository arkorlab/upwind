import { Buffer } from 'node:buffer';
import tls from 'node:tls';

/**
 * `tls.connect()` for a client that offers HTTP/1.1 among the protocols it can speak, and for one
 * that keeps the sessions it is told of. undici is both, and could reach no server over HTTPS.
 *
 * - workerd refuses a list of protocols outright (`The options.ALPNProtocols option is not
 *   implemented`), and its own connections offer a server none. A server that is offered none speaks
 *   HTTP/1.1, which a client that named `http/1.1` is ready for: undici names it on every connection
 *   it secures. A list without it is left to be refused, since its client would be answered in a
 *   protocol it did not ask for.
 * - workerd tells a client of a session where it has none to tell of: it listens for the address a
 *   connection is tried at, where Node.js listens for a session, and announces the port as one.
 *   undici keeps a session by a weak reference, which a number cannot have (`WeakRef: invalid
 *   target`). That is thrown where workerd has just secured the connection, once for each, into the
 *   log as a rejection nobody handled, and before workerd has put away what later ends the connection
 *   with `Client network socket disconnected before secure TLS connection was established`.
 */

/** The protocol a server speaks to a client that offers it none. */
const UNASKED = 'http/1.1';

/** `options` without its protocols, where the one a server speaks unasked is among them. */
function withoutProtocols(options: unknown): unknown {
  if (typeof options !== 'object' || options === null) return options;
  const { ALPNProtocols: protocols, ...rest } = options as { readonly ALPNProtocols?: unknown };
  if (!Array.isArray(protocols)) return options;
  return protocols.some((protocol) => String(protocol) === UNASKED) ? rest : options;
}

/** `socket`, telling of a session only what is one: Node.js hands a client its bytes. */
function withoutSessionsThatAreNone(socket: tls.TLSSocket): tls.TLSSocket {
  type Emit = (event: string | symbol, ...args: unknown[]) => boolean;
  const emit = socket.emit.bind(socket) as Emit;
  const value: Emit = (event, ...args) =>
    (event !== 'session' || Buffer.isBuffer(args[0])) && emit(event, ...args);
  Reflect.defineProperty(socket, 'emit', { value, configurable: true, writable: true });
  return socket;
}

export function installTlsOptions(): void {
  const native = Object.getOwnPropertyDescriptor(tls, 'connect');
  if (typeof native?.value !== 'function') return;
  const connect = native.value as (...args: unknown[]) => tls.TLSSocket;
  const value = (...args: unknown[]): tls.TLSSocket =>
    withoutSessionsThatAreNone(connect(...args.map((argument) => withoutProtocols(argument))));
  Reflect.defineProperty(tls, 'connect', { ...native, value });
}
