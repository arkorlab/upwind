import net, { type Socket } from 'node:net';
import { nextTick } from 'node:process';

/**
 * A connection given up while it is being made, as the client of a server that does not answer gives
 * it up once its `connectTimeout` has passed.
 *
 * Node.js tells the client at once (`error`, then `close`). workerd tells it when the attempt has
 * ended, which with such a server is never, so the timeout of `redis`, of an `ioredis` client and of
 * everything else on `node:net` and `node:tls` passed unheard and the request went on waiting.
 */

type Done = (error?: Error | null) => void;
type Destroy = (error: Error | null, done: Done) => void;
type Emit = (name: string | symbol, ...args: unknown[]) => boolean;

/** Has `close` told once: workerd tells it again when the attempt ends. */
function closingOnce(emit: Emit): Emit {
  let isClosed = false;
  function emitting(this: Socket, name: string | symbol, ...args: unknown[]): boolean {
    if (name === 'close') {
      if (isClosed) return false;
      isClosed = true;
    }
    return Reflect.apply(emit, this, [name, ...args]);
  }
  return emitting;
}

function tellingAtOnce(destroy: Destroy): Destroy {
  function destroying(this: Socket, error: Error | null, done: Done): void {
    if (!this.connecting) {
      Reflect.apply(destroy, this, [error, done]);
      return;
    }
    const told = { is: false };
    const tell: Done = (failure) => {
      if (told.is) return;
      told.is = true;
      done(failure);
    };
    Reflect.apply(destroy, this, [error, tell]);
    // Where nothing had been opened yet, workerd has told it all by now.
    if (told.is) return;
    const emit: Emit = Reflect.get(this, 'emit');
    Object.assign(this, { emit: closingOnce(emit) });
    tell(error);
    // A stream tells of its error a tick after it is given it.
    nextTick(() => {
      this.emit('close', error !== null);
    });
  }
  return destroying;
}

/** Has every connection of `node:net` and `node:tls` that is given up while it is made say so. */
export function installConnectingSockets(): void {
  const { prototype } = net.Socket;
  const destroy: Destroy = Reflect.get(prototype, '_destroy');
  Object.assign(prototype, { _destroy: tellingAtOnce(destroy) });
}
