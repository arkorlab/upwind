import { AsyncResource } from 'node:async_hooks';
import { Agent, type ClientRequestArgs } from 'node:http';
import { connect, type NetConnectOpts, type Socket } from 'node:net';

/**
 * How many connections are being opened at a time.
 *
 * The calls of a burst open one each, all in one turn of the event loop, and the system keeps those
 * the server has yet to accept in a queue. Windows refuses the next past 200, however long a queue
 * Node.js asks it for, and such a call was answered with a 500 (`connect ECONNREFUSED`). Linux drops
 * it past 512, and the client's end asks again a second later.
 */
const MAX_OPENING = 32;

/** An Agent that opens the connections of a burst a few at a time, the next as one before it is open. */
export class LoopbackAgent extends Agent {
  readonly #waiting: (() => void)[] = [];
  #opening = 0;

  #open(options: ClientRequestArgs): Socket {
    const socket = connect(options as NetConnectOpts);
    let opening = true;
    const settled = (): void => {
      if (!opening) return;
      opening = false;
      this.#opening -= 1;
      this.#waiting.shift()?.();
    };
    this.#opening += 1;
    socket.once('connect', settled);
    socket.once('close', settled);
    return socket;
  }

  override createConnection(
    options: ClientRequestArgs,
    opened?: (error: Error | null, socket: Socket) => void,
  ): Socket | undefined {
    if (opened === undefined || this.#opening < MAX_OPENING) return this.#open(options);
    // Called as another call's connection opens, and to run in the context of its own.
    const open = AsyncResource.bind(() => {
      opened(null, this.#open(options));
    });
    this.#waiting.push(open);
    return undefined;
  }
}
