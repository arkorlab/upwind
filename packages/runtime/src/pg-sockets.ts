import type { EventEmitter } from 'node:events';
import { nextTick } from 'node:process';

/**
 * The socket `pg` has for Workers (the package `pg-cloudflare`), given up as one of Node.js is.
 *
 * `pg` gives up a connection that takes longer than the application allows (`connectionTimeoutMillis`)
 * by destroying its socket, and then waits to hear that it is closed. This socket says so when its
 * connection is closed, which one that is still being made is not until the attempt has ended: a
 * database that did not answer at all was waited for without an end. Nor did it say what it was
 * destroyed for, so that `pg` told of "Connection terminated unexpectedly", not "timeout expired".
 */
interface CloudflareSocket extends EventEmitter {
  destroyed: boolean;
  /** The connection, from where it is asked for until it is closed. */
  readonly _cfSocket: { close(): Promise<void> } | null;
  connect(...args: unknown[]): Promise<unknown>;
  destroy(reason?: Error): this;
}

type CloudflareSocketClass = new (...args: unknown[]) => CloudflareSocket;

/** Closes what there is of a connection, about which nobody is to hear any more. */
function abandon({ _cfSocket: connection }: CloudflareSocket): void {
  if (connection === null) return;
  void connection.close().catch(() => {
    // One that is not made yet cannot be closed either, and fails here once the attempt has ended.
  });
}

export function scopedCloudflareSocket(RealSocket: CloudflareSocketClass): CloudflareSocketClass {
  return class extends RealSocket {
    #isClosed = false;

    override async connect(...args: unknown[]): Promise<unknown> {
      const connected = await super.connect(...args);
      // Asked for only after it was given up: the socket has to load what it connects with first.
      if (this.destroyed) abandon(this);
      return connected;
    }

    override destroy(reason?: Error): this {
      if (this.destroyed) return this;
      this.destroyed = true;
      nextTick(() => {
        if (reason !== undefined) this.emit('error', reason);
        this.emit('close');
      });
      abandon(this);
      return this;
    }

    override emit(event: string | symbol, ...args: unknown[]): boolean {
      if (this.#isClosed) return false;
      this.#isClosed = event === 'close';
      return super.emit(event, ...args);
    }
  };
}
