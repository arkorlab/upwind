import { createServer, type Server, type Socket } from 'node:net';

/**
 * A Redis server as far as a suite's commands need one: `HELLO`, with which a client asks for
 * RESP3, `PING`, `SELECT` of the 16 databases there are, `SET` and `GET` of one set of strings, and
 * `CLUSTER SLOTS`, all of which are its own; anything else is answered `OK`. What each connection
 * asked is recorded, and which connection asked it, so a suite can tell which requests shared one.
 */

const CRLF = '\r\n';

export interface RecordedCommand {
  readonly connection: number;
  readonly command: readonly string[];
}

export interface RedisWire {
  readonly port: number;
  readonly commands: RecordedCommand[];
  /** What it holds, for a suite to change as another client would. */
  readonly strings: Map<string, string>;
  /** The connections that are open. */
  readonly sockets: ReadonlySet<Socket>;
  close(): Promise<void>;
}

function bulk(value: string): string {
  return `$${String(Buffer.byteLength(value))}${CRLF}${value}${CRLF}`;
}

/** The command `text` starts with, an array of bulk strings, and how much of it that took. */
function firstCommand(text: string): { command: string[]; length: number } | undefined {
  const command: string[] = [];
  let at = 0;
  /** The next line, without the byte that says what it is. */
  const line = (): string | undefined => {
    const end = text.indexOf(CRLF, at);
    if (end === -1) return undefined;
    const value = text.slice(at + 1, end);
    at = end + CRLF.length;
    return value;
  };
  const count = line();
  if (count === undefined) return undefined;
  for (let index = 0; index < Number(count); index += 1) {
    const size = line();
    if (size === undefined || text.length < at + Number(size) + CRLF.length) return undefined;
    command.push(text.slice(at, at + Number(size)));
    at += Number(size) + CRLF.length;
  }
  return { command, length: at };
}

/** Listen on a port of the loopback interface: a free one, unless it is given. */
export async function startRedisWire(port = 0): Promise<RedisWire> {
  const commands: RecordedCommand[] = [];
  const strings = new Map<string, string>();
  const sockets = new Set<Socket>();
  let connections = 0;
  let listening = port;

  /** A list of one entry: the slots from the first to the last, and the server that has them. */
  function slots(): string {
    const node = `*3${CRLF}${bulk('127.0.0.1')}:${String(listening)}${CRLF}${bulk('node')}`;
    return `*1${CRLF}*3${CRLF}:0${CRLF}:16383${CRLF}${node}`;
  }

  function answer([name = '', key = '', value = '']: readonly string[]): string {
    switch (name) {
      case 'HELLO': {
        return `%1${CRLF}${bulk('proto')}:3${CRLF}`;
      }
      case 'PING': {
        return `+PONG${CRLF}`;
      }
      case 'SELECT': {
        return `${Number(key) < 16 ? '+OK' : '-ERR DB index is out of range'}${CRLF}`;
      }
      case 'SET': {
        strings.set(key, value);
        return `+OK${CRLF}`;
      }
      case 'GET': {
        return bulk(strings.get(key) ?? '');
      }
      case 'CLUSTER': {
        return key.toUpperCase() === 'SLOTS' ? slots() : bulk('cluster_state:ok');
      }
      default: {
        return `+OK${CRLF}`;
      }
    }
  }

  const server: Server = createServer((socket) => {
    connections += 1;
    const connection = connections;
    let pending = '';
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {
      // A client that went away: the suite's own assertions say what it expected.
    });
    socket.on('data', (chunk: Buffer) => {
      // The suites' commands are ASCII, so a character is a byte.
      pending += chunk.toString('latin1');
      for (let next = firstCommand(pending); next !== undefined; next = firstCommand(pending)) {
        pending = pending.slice(next.length);
        const [name = '', ...args] = next.command;
        const command = [name.toUpperCase(), ...args];
        commands.push({ connection, command });
        socket.write(answer(command));
      }
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(port, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  listening = address.port;
  return {
    port: listening,
    commands,
    strings,
    sockets,
    close: async () => {
      const closed = new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
      for (const socket of sockets) socket.destroy();
      await closed;
    },
  };
}
