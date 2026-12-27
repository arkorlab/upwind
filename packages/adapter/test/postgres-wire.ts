import { createServer, type Server, type Socket } from 'node:net';

/**
 * A PostgreSQL server as far as a suite's queries need one: the protocol's startup with no
 * password, the simple query, and the extended protocol postgres.js prepares every query with.
 * `select <n> as <name>` answers one row, one int4 column, and `select list as <name>` one of a type
 * the database was given; the catalog queries postgres.js asks for the array types with, in its
 * release 3 and in its release 4, answer one type; `begin`, `commit` and `rollback` move the
 * transaction status; anything else answers no rows. What each connection asked is recorded, and which
 * connection asked it, so a suite can tell which requests shared one.
 */

const CHAR = 18;
const INT4 = 23;
const OID = 26;
const INT4_ARRAY = 1007;
/** A type the application's database has, and that of a list of it. */
const OWN = 16_384;
const OWN_ARRAY = 16_385;
const PROTOCOL_3 = 196_608;
const SSL_REQUEST = 80_877_103;
const CANCEL_REQUEST = 80_877_102;
const HEADER = 5;
const STARTUP_HEADER = 8;
const SELECT_ONE = /^select (?<value>\d+|list) as (?<name>\w+)$/iu;
const FIRST_WORD = /^\w+/u;

interface Column {
  readonly name: string;
  readonly type: number;
}

interface Result {
  readonly columns: readonly Column[];
  readonly rows: readonly (readonly string[])[];
  readonly tag: string;
}

export interface RecordedQuery {
  readonly connection: number;
  readonly text: string;
}

export interface PostgresWire {
  readonly port: number;
  readonly queries: RecordedQuery[];
  /** How many connections have been opened. */
  connections(): number;
  close(): Promise<void>;
}

function firstWord(text: string): string {
  return FIRST_WORD.exec(text.trim())?.[0].toLowerCase() ?? '';
}

function resultOf(text: string): Result {
  const selected = SELECT_ONE.exec(text.trim());
  if (selected?.groups !== undefined) {
    const { value = '', name = '' } = selected.groups;
    return value === 'list'
      ? { columns: [{ name, type: OWN_ARRAY }], rows: [['{a,b}']], tag: 'SELECT 1' }
      : { columns: [{ name, type: INT4 }], rows: [[value]], tag: 'SELECT 1' };
  }
  if (text.includes('typelem::int as element')) {
    return {
      columns: [
        { name: 'oid', type: INT4 },
        { name: 'element', type: INT4 },
        { name: 'delimiter', type: CHAR },
        { name: 'base', type: INT4 },
        { name: 'kind', type: CHAR },
      ],
      rows: [[String(OWN_ARRAY), String(OWN), ',', '0', 'b']],
      tag: 'SELECT 1',
    };
  }
  if (text.includes('pg_catalog.pg_type')) {
    return {
      columns: [
        { name: 'oid', type: OID },
        { name: 'typarray', type: OID },
      ],
      rows: [[String(INT4), String(INT4_ARRAY)]],
      tag: 'SELECT 1',
    };
  }
  const command = firstWord(text).toUpperCase();
  return { columns: [], rows: [], tag: command === 'SELECT' ? 'SELECT 0' : command };
}

function message(type: string, ...parts: readonly Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  const header = Buffer.alloc(HEADER);
  header.write(type, 0, 'latin1');
  header.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([header, body]);
}

function int16(value: number): Buffer {
  const buffer = Buffer.alloc(2);
  buffer.writeInt16BE(value);
  return buffer;
}

function int32(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeInt32BE(value);
  return buffer;
}

function cstring(value: string): Buffer {
  return Buffer.from(`${value}\0`, 'utf8');
}

function field(column: Column): Buffer[] {
  return [
    cstring(column.name),
    int32(0),
    int16(0),
    int32(column.type),
    int16(4),
    int32(-1),
    int16(0),
  ];
}

function rowDescription(columns: readonly Column[]): Buffer {
  if (columns.length === 0) return message('n');
  return message('T', int16(columns.length), ...columns.flatMap((column) => field(column)));
}

function dataRow(row: readonly string[]): Buffer {
  const values = row.flatMap((value) => {
    const bytes = Buffer.from(value, 'utf8');
    return [int32(bytes.length), bytes];
  });
  return message('D', int16(row.length), ...values);
}

function rowsAndTag(result: Result): Buffer[] {
  return [...result.rows.map((row) => dataRow(row)), message('C', cstring(result.tag))];
}

function parameterDescription(text: string): Buffer {
  let highest = 0;
  for (const match of text.matchAll(/\$(?<index>\d+)/gu)) {
    highest = Math.max(highest, Number(match.groups?.['index']));
  }
  const types = Array.from({ length: highest }, () => int32(0));
  return message('t', int16(highest), ...types);
}

/** A reader over one frontend message's body. */
class Body {
  readonly #bytes: Buffer;
  #offset = 0;

  constructor(bytes: Buffer) {
    this.#bytes = bytes;
  }

  cstring(): string {
    const end = this.#bytes.indexOf(0, this.#offset);
    const value = this.#bytes.toString('utf8', this.#offset, end);
    this.#offset = end + 1;
    return value;
  }

  byte(): string {
    const value = this.#bytes.toString('latin1', this.#offset, this.#offset + 1);
    this.#offset += 1;
    return value;
  }
}

/** One client's connection: its startup, then its messages, answered as they arrive. */
class Connection {
  readonly #socket: Socket;
  readonly #id: number;
  readonly #queries: RecordedQuery[];
  readonly #statements = new Map<string, string>();
  readonly #portals = new Map<string, string>();
  #pending = Buffer.alloc(0);
  #started = false;
  #inTransaction = false;

  constructor(socket: Socket, id: number, queries: RecordedQuery[]) {
    this.#socket = socket;
    this.#id = id;
    this.#queries = queries;
    socket.on('data', (chunk: Buffer) => {
      this.#pending = Buffer.concat([this.#pending, chunk]);
      this.#drain();
    });
    socket.on('error', () => {
      // A client that went away mid-message: the suite's own assertions say what it expected.
    });
  }

  #drain(): void {
    for (;;) {
      const answer = this.#started ? this.#nextMessage() : this.#nextStartup();
      if (answer === undefined) return;
      if (answer.length > 0 && !this.#socket.destroyed) this.#socket.write(Buffer.concat(answer));
    }
  }

  #ready(): Buffer {
    return message('Z', Buffer.from(this.#inTransaction ? 'T' : 'I', 'latin1'));
  }

  #record(text: string): Result {
    this.#queries.push({ connection: this.#id, text });
    const word = firstWord(text);
    if (word === 'begin') {
      this.#inTransaction = true;
    } else if (word === 'commit' || word === 'rollback') {
      this.#inTransaction = false;
    }
    return resultOf(text);
  }

  /** The startup packet, or a request for TLS before it; `undefined` until one has arrived. */
  #nextStartup(): Buffer[] | undefined {
    if (this.#pending.length < STARTUP_HEADER) return undefined;
    const length = this.#pending.readInt32BE(0);
    if (this.#pending.length < length) return undefined;
    const code = this.#pending.readInt32BE(4);
    this.#pending = this.#pending.subarray(length);
    if (code === SSL_REQUEST) return [Buffer.from('N', 'latin1')];
    if (code === CANCEL_REQUEST) {
      this.#socket.end();
      return undefined;
    }
    if (code !== PROTOCOL_3) throw new Error(`unsupported protocol ${String(code)}`);
    this.#started = true;
    const serverVersion = message('S', cstring('server_version'), cstring('16.0'));
    return [
      message('R', int32(0)),
      serverVersion,
      message('K', int32(this.#id), int32(this.#id)),
      this.#ready(),
    ];
  }

  /** The next whole frontend message's answer; `undefined` until one has arrived. */
  #nextMessage(): Buffer[] | undefined {
    if (this.#pending.length < HEADER) return undefined;
    const type = this.#pending.toString('latin1', 0, 1);
    const length = this.#pending.readInt32BE(1);
    if (this.#pending.length < length + 1) return undefined;
    const body = new Body(this.#pending.subarray(HEADER, length + 1));
    this.#pending = this.#pending.subarray(length + 1);
    return this.#answer(type, body);
  }

  #answer(type: string, body: Body): Buffer[] {
    switch (type) {
      case 'Q': {
        const result = this.#record(body.cstring());
        return [rowDescription(result.columns), ...rowsAndTag(result), this.#ready()];
      }
      case 'P': {
        const name = body.cstring();
        this.#statements.set(name, body.cstring());
        return [message('1')];
      }
      case 'B': {
        const portal = body.cstring();
        this.#portals.set(portal, this.#statements.get(body.cstring()) ?? '');
        return [message('2')];
      }
      case 'D': {
        return this.#describe(body);
      }
      case 'E': {
        const text = this.#portals.get(body.cstring()) ?? '';
        return rowsAndTag(this.#record(text));
      }
      case 'C': {
        return [message('3')];
      }
      case 'S': {
        return [this.#ready()];
      }
      case 'X': {
        this.#socket.end();
        return [];
      }
      default: {
        // `H` (Flush): every answer above is written as it is made.
        return [];
      }
    }
  }

  #describe(body: Body): Buffer[] {
    const kind = body.byte();
    const name = body.cstring();
    const text = (kind === 'S' ? this.#statements : this.#portals).get(name) ?? '';
    const columns = resultOf(text).columns;
    if (kind === 'P') return [rowDescription(columns)];
    return [parameterDescription(text), rowDescription(columns)];
  }
}

/** Listen on a free port of the loopback interface. */
export async function startPostgresWire(): Promise<PostgresWire> {
  const queries: RecordedQuery[] = [];
  const sockets = new Set<Socket>();
  const opened: Connection[] = [];
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    opened.push(new Connection(socket, opened.length + 1, queries));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return {
    port: address.port,
    queries,
    connections: () => opened.length,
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
