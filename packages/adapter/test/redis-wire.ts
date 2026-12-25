import { createServer, type Socket } from 'node:net';

/**
 * A Redis server as far as a client that sets and gets a key asks for one: it keeps what it is given,
 * says which commands came over which connection, and refuses what it does not know. What it answers
 * reads the same in RESP 2 and 3, but for the map that greets a client which asks for the latter.
 */
export interface RedisWire {
  readonly port: number;
  /** Every command it was sent but those of a client introducing itself, with its connection. */
  readonly commands: readonly { readonly connection: number; readonly text: string }[];
  close: () => Promise<void>;
}

const CRLF = '\r\n';
const LOOPBACK = '127.0.0.1';

/** The commands `text` begins with, whole, and what is left of it: arrays of bulk strings. */
function parsed(text: string): { readonly commands: string[][]; readonly rest: string } {
  const commands: string[][] = [];
  let rest = text;
  for (;;) {
    const parts = rest.split(CRLF);
    const count = Number(parts[0]?.slice(1));
    // The array's own line, two for each string, and the empty one the last of them ends in.
    const lines = 1 + 2 * count;
    if (!rest.startsWith('*') || parts.length <= lines) return { commands, rest };
    commands.push(parts.slice(1, lines).filter((_line, index) => index % 2 === 1));
    rest = parts.slice(lines).join(CRLF);
  }
}

function bulk(value: string | undefined): string {
  return value === undefined ? `$-1${CRLF}` : `$${String(value.length)}${CRLF}${value}${CRLF}`;
}

export async function startRedisWire(): Promise<RedisWire> {
  const kept = new Map<string, string>();
  const commands: { connection: number; text: string }[] = [];
  const sockets = new Set<Socket>();
  let connections = 0;

  function answer(
    connection: number,
    [name = '', key = '', value = '']: readonly string[],
  ): string {
    const command = name.toUpperCase();
    if (command === 'HELLO') return `%1${CRLF}${bulk('server')}${bulk('redis')}`;
    if (command === 'INFO') return bulk(`redis_version:7.0.0${CRLF}loading:0${CRLF}`);
    if (command === 'CLIENT') return `+OK${CRLF}`;
    if (command !== 'SET' && command !== 'GET') return `-ERR unknown command '${name}'${CRLF}`;
    commands.push({ connection, text: `${command} ${key}` });
    if (command === 'GET') return bulk(kept.get(key));
    kept.set(key, value);
    return `+OK${CRLF}`;
  }

  const server = createServer((socket) => {
    connections += 1;
    const connection = connections;
    let pending = '';
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    socket.on('data', (data) => {
      const { commands: asked, rest } = parsed(pending + data.toString('latin1'));
      pending = rest;
      socket.write(asked.map((command) => answer(connection, command)).join(''));
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, LOOPBACK, resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return {
    port: address.port,
    commands,
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    },
  };
}
