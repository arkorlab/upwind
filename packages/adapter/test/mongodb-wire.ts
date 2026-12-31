import { createServer, type Server, type Socket } from 'node:net';

import { BSON, type Document } from 'mongodb';

/**
 * A MongoDB server as far as a suite's operations need one: the primary of a replica set of its
 * own, which `hello` says, `insert` into its collections, `find` of a document by its `_id`, `sleep`
 * for so many milliseconds, and anything else answered as done, a transaction's commands as well.
 * What each connection asked is recorded, and which connection asked it, so a suite can tell which
 * requests shared one.
 */

const HEADER = 16;
const FLAGS = 4;
const OP_REPLY = 1;
const OP_QUERY = 2004;
const OP_MSG = 2013;
/** What a server may answer at once, as MongoDB says. */
const LIMITS = {
  maxBsonObjectSize: 16_777_216,
  maxMessageSizeBytes: 48_000_000,
  maxWriteBatchSize: 100_000,
};

export interface RecordedOperation {
  readonly connection: number;
  /** Its name, `insert`, and what it is of: a collection's name, or 1. */
  readonly name: string;
  readonly of: unknown;
  readonly inTransaction: boolean;
}

export interface MongodbWire {
  readonly port: number;
  readonly operations: RecordedOperation[];
  close(): Promise<void>;
}

function int32(...values: readonly number[]): Buffer {
  const buffer = Buffer.alloc(values.length * 4);
  for (const [index, value] of values.entries()) buffer.writeInt32LE(value, index * 4);
  return buffer;
}

/** A command, and the lists of documents a client may send after it, each by its name. */
function commandOf(body: Buffer): Document {
  let at = FLAGS;
  const documents: Document = {};
  let command: Document = {};
  while (at < body.length) {
    const kind = body.readUInt8(at);
    const length = body.readInt32LE(at + 1);
    const section = body.subarray(at + 1, at + 1 + length);
    if (kind === 0) {
      command = BSON.deserialize(section);
    } else {
      const nameEnd = section.indexOf(0, 4);
      const list: Document[] = [];
      let from = nameEnd + 1;
      while (from < length) {
        const end = from + section.readInt32LE(from);
        list.push(BSON.deserialize(section.subarray(from, end)));
        from = end;
      }
      documents[section.toString('utf8', 4, nameEnd)] = list;
    }
    at += 1 + length;
  }
  return { ...command, ...documents };
}

/** Listen on a free port of the loopback interface. */
export async function startMongodbWire(): Promise<MongodbWire> {
  const operations: RecordedOperation[] = [];
  const documents = new Map<string, Document>();
  const sockets = new Set<Socket>();
  let connections = 0;
  let host = '';

  function hello(): Document {
    return {
      ...LIMITS,
      hosts: [host],
      me: host,
      primary: host,
      setName: 'rs',
      setVersion: 1,
      isWritablePrimary: true,
      ismaster: true,
      helloOk: true,
      localTime: new Date(),
      logicalSessionTimeoutMinutes: 30,
      minWireVersion: 0,
      maxWireVersion: 25,
    };
  }

  function answer(connection: number, command: Document): Document {
    const [name = '', of] = Object.entries(command)[0] ?? [];
    if (name === 'hello' || name === 'ismaster') return hello();
    operations.push({ connection, name, of, inTransaction: command['autocommit'] === false });
    if (name === 'insert') {
      const inserted = command['documents'] as Document[];
      for (const document of inserted) documents.set(String(document['_id']), document);
      return { n: inserted.length };
    }
    if (name === 'find') {
      const { _id: id } = command['filter'] as Document;
      const found = documents.get(String(id));
      const ns = `${String(command['$db'])}.${String(of)}`;
      return {
        cursor: { id: BSON.Long.ZERO, ns, firstBatch: found === undefined ? [] : [found] },
      };
    }
    return {};
  }

  /** The answer to a message, in the kind of message that answers its kind, and what it waits for. */
  function reply(connection: number, message: Buffer): { answered: Buffer; millis: number } {
    const request = message.readInt32LE(4);
    const kind = message.readInt32LE(12);
    const body = message.subarray(HEADER);
    const command =
      kind === OP_QUERY
        ? BSON.deserialize(body.subarray(body.indexOf(0, FLAGS) + 9))
        : commandOf(body);
    const document = BSON.serialize({ ...answer(connection, command), ok: 1 });
    const before =
      kind === OP_QUERY ? int32(0, 0, 0, 0, 1) : Buffer.concat([int32(0), Buffer.alloc(1)]);
    const header = int32(
      HEADER + before.length + document.length,
      0,
      request,
      kind === OP_QUERY ? OP_REPLY : OP_MSG,
    );
    const { millis = 0 } = command as { readonly millis?: number };
    return { answered: Buffer.concat([header, before, document]), millis };
  }

  const server: Server = createServer((socket) => {
    connections += 1;
    const connection = connections;
    let pending = Buffer.alloc(0);
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {
      // A client that went away: the suite's own assertions say what it expected.
    });
    socket.on('data', (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= HEADER && pending.length >= pending.readInt32LE(0)) {
        const length = pending.readInt32LE(0);
        const { answered, millis } = reply(connection, pending.subarray(0, length));
        pending = pending.subarray(length);
        if (millis === 0) socket.write(answered);
        else setTimeout(() => socket.write(answered), millis);
      }
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  host = `127.0.0.1:${String(address.port)}`;
  return {
    port: address.port,
    operations,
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
