import { createServer, type Server, type Socket } from 'node:net';

/**
 * A MySQL server as far as a suite's queries need one: it takes any sign-in, `select <n> as <name>`
 * answers one row, one integer column, and anything else answers no rows. What each connection
 * asked is recorded, and which connection asked it, so a suite can tell which requests shared one.
 */

const HEADER = 4;
/** Protocol 4.1 with a database, transactions and a password by plugin; neither TLS nor compression. */
const CAPABILITIES = 0x00_08_a2_0d;
const UTF8MB4 = 45;
const AUTOCOMMIT = 2;
const INT = 3;
const INT_LENGTH = 11;
const PLUGIN = 'mysql_native_password';
/** What a password is mixed with, in the two parts the packet has it in. */
const SALT = ['8 bytes.', 'and 12 more.'];
const QUIT = 1;
const QUERY = 3;
const SELECT_ONE = /^select (?<value>\d+) as (?<name>\w+)$/iu;

export interface RecordedStatement {
  readonly connection: number;
  readonly text: string;
}

export interface MysqlWire {
  readonly port: number;
  readonly statements: RecordedStatement[];
  /** How many connections have been opened. */
  connections(): number;
  close(): Promise<void>;
}

function little(value: number, bytes: number): Buffer {
  const buffer = Buffer.alloc(bytes);
  buffer.writeUIntLE(value, 0, bytes);
  return buffer;
}

function cstring(value: string): Buffer {
  return Buffer.from(`${value}\0`, 'utf8');
}

/** Text with its length before it, which is one byte for any this server says. */
function counted(value: string): Buffer {
  const bytes = Buffer.from(value, 'utf8');
  return Buffer.concat([little(bytes.length, 1), bytes]);
}

/** Packets one after another, the first of them the one of number `first`. */
function packets(first: number, bodies: readonly Buffer[]): Buffer {
  return Buffer.concat(
    bodies.flatMap((body, index) => [little(body.length, 3), little(first + index, 1), body]),
  );
}

function greeting(connection: number): Buffer {
  const [first = '', second = ''] = SALT;
  return Buffer.concat([
    little(10, 1),
    cstring('8.4.0'),
    little(connection, 4),
    cstring(first),
    little(CAPABILITIES % 0x1_00_00, 2),
    little(UTF8MB4, 1),
    little(AUTOCOMMIT, 2),
    little(Math.floor(CAPABILITIES / 0x1_00_00), 2),
    little(SALT.join('\0').length, 1),
    Buffer.alloc(10),
    cstring(second),
    cstring(PLUGIN),
  ]);
}

/** Done: no row changed, and no id given to one. */
const OK = Buffer.concat([Buffer.alloc(3), little(AUTOCOMMIT, 2), Buffer.alloc(2)]);
/** The end of the columns, and of the rows. */
const END = Buffer.concat([Buffer.from([0xfe]), Buffer.alloc(2), little(AUTOCOMMIT, 2)]);

function column(name: string): Buffer {
  return Buffer.concat([
    ...['def', 'app', '', '', name, name].map((text) => counted(text)),
    little(12, 1),
    little(UTF8MB4, 2),
    little(INT_LENGTH, 4),
    little(INT, 1),
    Buffer.alloc(5),
  ]);
}

function resultOf(text: string): Buffer[] {
  const selected = SELECT_ONE.exec(text.trim());
  if (selected?.groups === undefined) return [OK];
  const { value = '', name = '' } = selected.groups;
  return [little(1, 1), column(name), END, counted(value), END];
}

/** Listen on a free port of the loopback interface. */
export async function startMysqlWire(): Promise<MysqlWire> {
  const statements: RecordedStatement[] = [];
  const sockets = new Set<Socket>();
  let connections = 0;

  const server: Server = createServer((socket) => {
    connections += 1;
    const connection = connections;
    let pending = Buffer.alloc(0);
    let signedIn = false;

    /** What a packet of the client is answered with; none for the one that takes its leave. */
    function answer(body: Buffer, number: number): Buffer {
      if (!signedIn) {
        signedIn = true;
        return packets(number + 1, [OK]);
      }
      const [command] = body;
      if (command === QUIT) return Buffer.alloc(0);
      if (command !== QUERY) return packets(1, [OK]);
      const text = body.toString('utf8', 1);
      statements.push({ connection, text });
      return packets(1, resultOf(text));
    }

    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {
      // A client that went away: the suite's own assertions say what it expected.
    });
    socket.on('data', (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= HEADER) {
        const end = HEADER + pending.readUIntLE(0, 3);
        if (pending.length < end) return;
        socket.write(answer(pending.subarray(HEADER, end), pending.readUInt8(HEADER - 1)));
        pending = pending.subarray(end);
      }
    });
    socket.write(packets(0, [greeting(connection)]));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return {
    port: address.port,
    statements,
    connections: () => connections,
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
