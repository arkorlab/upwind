import type { Server, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { setImmediate as turn } from 'node:timers/promises';

/** How long a stopping server waits for the rest of a first request it has begun to read. */
const HEAD_MS = 1000;

/**
 * The connections of a server, each with the last answer given it to carry, for the server to close
 * by: one that carries nothing closes at once, and the others with their answer, sent whole.
 *
 * `http.Server#close` does neither. An answer that has ended counts as gone while its last bytes are
 * still being written to a slow client, and is cut; a connection that was answering stays for the
 * keep-alive timeout after its answer; and on Node.js 24 one that no request ever came on stays for
 * as long as its client likes.
 */
export class NativeConnections {
  readonly #server: Server;
  readonly #answers = new Map<Socket, ServerResponse | undefined>();
  #closing = false;

  constructor(server: Server) {
    this.#server = server;
    server.on('connection', (socket) => {
      this.#answers.set(socket, undefined);
      socket.once('close', () => {
        this.#answers.delete(socket);
      });
    });
  }

  /**
   * A client sends a request again where the connection it reused was closed on it, and not where
   * the connection was new: a first request on its way in is given the time to arrive.
   */
  #closeUnasked(socket: Socket): void {
    if (socket.bytesRead === 0) {
      socket.destroy();
      return;
    }
    setTimeout(() => {
      if (this.#answers.get(socket) === undefined) socket.destroy();
    }, HEAD_MS);
  }

  /** The client is told where the headers are still to be written, and sends nothing more on it. */
  #closeAfter(answer: ServerResponse): void {
    if (!answer.headersSent) {
      answer.setHeader('connection', 'close');
      return;
    }
    const { socket } = answer.req;
    answer.once('finish', () => {
      // A request sent ahead of this answer is answered on the same connection, and closes it.
      if (this.#answers.get(socket) === answer) socket.destroySoon();
    });
  }

  /** Told of each answer before anything is written to it. */
  carry(answer: ServerResponse): void {
    this.#answers.set(answer.req.socket, answer);
    if (this.#closing) this.#closeAfter(answer);
  }

  /** Takes no connection more, and resolves once the last one has closed. */
  async close(): Promise<void> {
    this.#closing = true;
    this.#server.closeIdleConnections = () => {
      // `http.Server#close` begins with it, by its own idea of idle: they are closed below instead.
      // The `close` of `net.Server` does not, but Bun's HTTP server is no `net.Server`.
    };
    const closed = new Promise<void>((resolve) => {
      this.#server.close(() => {
        resolve();
      });
    });
    for (const answer of this.#answers.values())
      if (answer?.writableFinished === false) this.#closeAfter(answer);
    // A request may have arrived already on a connection that looks idle. It is read in the event
    // loop's next turn, which the second of these ends, and answered as any other.
    await turn();
    await turn();
    for (const [socket, answer] of this.#answers) {
      if (answer === undefined) this.#closeUnasked(socket);
      else if (answer.writableFinished) socket.destroy();
    }
    await closed;
  }
}
