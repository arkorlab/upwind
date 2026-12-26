import net from 'node:net';
import process from 'node:process';

/**
 * A socket that is destroyed before it is connected says so at once, as it does on Node.js.
 *
 * workerd closes a connection it is still opening only once the attempt has ended, and tells of
 * `error` and `close` after that. The attempt may never end: the TCP handshake with a server that
 * drops what it is sent, the TLS handshake with one that accepts and then says nothing. Destroying
 * the socket is how a client gives up on such a server (`connect.timeout` of undici,
 * `connectTimeout` of `redis` and of ioredis), and it is by one of the two events that it learns it
 * has: the timeout came and nobody was told, and the request that asked waited for as long as it
 * was let. (`pg` connects through a socket of its own on Workers, which
 * `cloudflareSocketDestroyed` is for.)
 *
 * So a socket destroyed while it is connecting is called back at once. workerd goes on to close what
 * it was opening, and what it tells of that later is not told a second time.
 */

type Told = (error?: Error | null) => void;
type Destroy = (this: net.Socket, error: Error | null, told: Told) => void;

/** `close` once: workerd tells of it again when the attempt it is closing has ended. */
function tellingOfCloseOnce(socket: net.Socket): void {
  type Emit = (event: string | symbol, ...args: unknown[]) => boolean;
  const emit = socket.emit.bind(socket) as Emit;
  let closed = false;
  const value: Emit = (event, ...args) => {
    if (event === 'close') {
      if (closed) return false;
      closed = true;
    }
    return emit(event, ...args);
  };
  Reflect.defineProperty(socket, 'emit', { value, configurable: true, writable: true });
}

function tellingAtOnce(native: Destroy): Destroy {
  return function destroy(this: net.Socket, error, told) {
    if (!this.connecting) {
      Reflect.apply(native, this, [error, told]);
      return;
    }
    const heard = { told: false };
    const once: Told = (failure) => {
      if (heard.told) return;
      heard.told = true;
      told(failure);
    };
    Reflect.apply(native, this, [error, once]);
    // Told already where nothing was being opened yet, and then `close` is workerd's to tell.
    if (heard.told) return;
    tellingOfCloseOnce(this);
    once(error);
    // After `error`, which a stream tells of on the tick that follows its being called back.
    process.nextTick(() => {
      this.emit('close', error !== null);
    });
  };
}

export function installConnectingSockets(): void {
  const destroy = Object.getOwnPropertyDescriptor(net.Socket.prototype, '_destroy');
  if (typeof destroy?.value !== 'function') return;
  const value = tellingAtOnce(destroy.value as Destroy);
  Reflect.defineProperty(net.Socket.prototype, '_destroy', { ...destroy, value });
}
