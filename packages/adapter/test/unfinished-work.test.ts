import { connect, createServer, type Server, type Socket } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type RunningApplication, startApplication, wait } from './database-application.ts';
import { type MongodbWire, startMongodbWire } from './mongodb-wire.ts';
import { type MysqlWire, startMysqlWire } from './mysql-wire.ts';
import { type PostgresWire, startPostgresWire } from './postgres-wire.ts';
import { type RedisWire, startRedisWire } from './redis-wire.ts';
import { type SmtpWire, startSmtpWire } from './smtp-wire.ts';

/**
 * An application that answers before its clients are done. In Node.js an answer ends nothing of what
 * a request has begun: what is being written is written, and a client that is connecting is
 * connected, for every request after it. Its servers are far enough away for either to take longer
 * than the answer.
 */
const APPLICATION = `
import Redis from 'ioredis';
import mariadb from 'mariadb';
import { MongoClient } from 'mongodb';
import mysql from 'mysql2/promise';
import nodemailer from 'nodemailer';
import pg from 'pg';
import postgres from 'postgres';
import { createClient } from 'redis';
import tarn from 'tarn';

/** knex's way with the pool it keeps its connections in, whichever database they are to. */
function knexPool() {
  const pool = new tarn.Pool({
    create: () => mysql.createConnection(__MYSQL_URL__),
    destroy: (connection) => connection.destroy(),
    min: 0,
    max: 5,
  });
  return async (statement) => {
    const connection = await pool.acquire().promise;
    try {
      return await connection.query(statement);
    } finally {
      pool.release(connection);
    }
  };
}

/** Each made once, for every request there is, and connected ahead of the first to need it. */
function clients() {
  const { hostname: host, port } = new URL(__MYSQL_URL__);
  const pool = new pg.Pool({ connectionString: __POSTGRES_URL__ });
  const sql = postgres(__POSTGRES_URL__);
  const mysqlPool = mysql.createPool(__MYSQL_URL__);
  const mariadbPool = mariadb.createPool({ host, port: Number(port), user: 'app' });
  const mongo = new MongoClient(__MONGODB_URL__);
  const ioredis = new Redis(__REDIS_URL__);
  const redis = createClient({ url: __REDIS_URL__ });
  redis.on('error', () => {});
  const knex = knexPool();
  return {
    ioredis: { ready: ioredis.ping(), write: (what) => ioredis.set(what, 'written') },
    mariadb: { ready: mariadbPool.query('select 1 as one'), write: (what) => mariadbPool.query(what) },
    mongodb: { ready: mongo.connect(), write: (what) => mongo.db().collection(what).insertOne({}) },
    "mongodb, in the application's session": {
      write: async (what) => {
        const session = mongo.startSession();
        await mongo.db().command({ sleep: 1, millis: 300 }, { session });
        return mongo.db().collection(what).insertOne({}, { session });
      },
    },
    mysql2: { ready: mysqlPool.query('select 1 as one'), write: (what) => mysqlPool.query(what) },
    pg: { ready: pool.query('select 1 as one'), write: (what) => pool.query(what) },
    postgres: { ready: sql\`select 1 as one\`.execute(), write: (what) => sql.unsafe(what).execute() },
    redis: { ready: redis.connect(), write: (what) => redis.set(what, 'written') },
    tarn: { ready: knex('select 1 as one'), write: knex },
  };
}

function mails() {
  const direct = nodemailer.createTransport(__SMTP_URL__);
  const pooled = nodemailer.createTransport(\`\${__SMTP_URL__}?pool=true\`);
  const message = (subject) => ({ from: 'a@app.test', to: 'b@app.test', subject, text: 'Hello' });
  return {
    nodemailer: { write: (what) => direct.sendMail(message(what)) },
    "nodemailer's pool": { write: (what) => pooled.sendMail(message(what)) },
    'nodemailer, called back': { write: (what) => direct.sendMail(message(what), () => {}) },
  };
}

let made;

export async function route(pathname) {
  made ??= { ...clients(), ...mails() };
  const [, asked, name] = pathname.split('/').map(decodeURIComponent);
  const { ready, write } = made[name] ?? {};
  switch (asked) {
    case 'connected':
      await ready;
      await write(name + ' has connected');
      return 'written';
    case 'waiting':
      await write(name + ' was waited for');
      return 'written';
    case 'leaving':
      write(name + ' was left');
      return 'answered';
    default:
      return 'answered';
  }
}
`;

/** How long each server takes to take a connection. */
const AWAY_MS = 200;
/** How soon a visitor leaves: a request has begun by then, and is not done. */
const LEAVING_MS = 100;

/** What listens for `port`, some distance ahead of it. */
async function startAhead(port: number): Promise<{ port: number; close(): Promise<void> }> {
  const sockets = new Set<Socket>();
  const keep = (socket: Socket): Socket => {
    sockets.add(socket);
    // Either side of a connection that workerd closed with its request.
    return socket.on('error', () => socket.destroy()).on('close', () => sockets.delete(socket));
  };
  const server: Server = createServer((socket) => {
    keep(socket);
    setTimeout(() => {
      socket.pipe(keep(connect(port, '127.0.0.1'))).pipe(socket);
    }, AWAY_MS);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return {
    port: address.port,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => {
        server.close(resolve);
      });
    },
  };
}

describe('what a request has begun with a client as it answers', { timeout: 60_000 }, () => {
  const closing: { close(): Promise<void> }[] = [];
  let application: RunningApplication;
  let mongodb: MongodbWire;
  let mysql: MysqlWire;
  let postgres: PostgresWire;
  let redis: RedisWire;
  let smtp: SmtpWire;

  beforeAll(async () => {
    [mongodb, mysql, postgres, redis, smtp] = await Promise.all([
      startMongodbWire(),
      startMysqlWire(),
      startPostgresWire(),
      startRedisWire(),
      startSmtpWire(),
    ]);
    closing.push(mongodb, mysql, postgres, redis, smtp);
    /** Where the application finds a server. */
    const ahead = async ({ port }: { readonly port: number }): Promise<string> => {
      const server = await startAhead(port);
      closing.push(server);
      return `127.0.0.1:${String(server.port)}`;
    };
    application = await startApplication('app bundle', {
      source: APPLICATION,
      drivers: {
        ioredis: 'ioredis',
        mariadb: 'mariadb',
        mongodb: 'mongodb',
        mysql2: 'mysql2',
        nodemailer: 'nodemailer',
        pg: 'pg',
        postgres: 'postgres',
        redis: 'redis',
        tarn: 'tarn',
      },
      servers: {
        __MONGODB_URL__: `mongodb://${await ahead(mongodb)}/app`,
        __MYSQL_URL__: `mysql://app@${await ahead(mysql)}/app`,
        __POSTGRES_URL__: `postgres://app@${await ahead(postgres)}/app`,
        __REDIS_URL__: `redis://${await ahead(redis)}`,
        __SMTP_URL__: `smtp://${await ahead(smtp)}`,
      },
    });
    closing.unshift(application);

    // The first request makes the clients and needs none of them.
    await application.get('/');
  });

  afterAll(async () => {
    for (const each of closing) await each.close();
  });

  /** What the servers have been told to write, each as its clients are told it. */
  function written(): unknown[] {
    return [
      ...mongodb.operations.map(({ of }) => of),
      ...mysql.statements.map(({ text }) => text),
      ...postgres.queries.map(({ text }) => text),
      ...redis.commands.map(({ command }) => command[1]),
      ...smtp.messages.map(({ subject }) => subject),
    ];
  }

  const CLIENTS = ['ioredis', 'mariadb', 'mongodb', 'mysql2', 'pg', 'postgres', 'redis', 'tarn'];

  it.each(CLIENTS)('has %s connected for the requests after it', async (name) => {
    await expect(application.get(`/connected/${name}`)).resolves.toStrictEqual({
      status: 200,
      body: 'written',
    });
    expect(written()).toContain(`${name} has connected`);
  });

  it.each([
    ...CLIENTS,
    "mongodb, in the application's session",
    'nodemailer',
    "nodemailer's pool",
    'nodemailer, called back',
  ])('is written by %s once it has answered', async (name) => {
    const what = `${name} was left`;

    await expect(application.get(`/leaving/${encodeURIComponent(name)}`)).resolves.toStrictEqual({
      status: 200,
      body: 'answered',
    });
    expect(written()).not.toContain(what);

    await wait(() => written().includes(what), what);

    expect(written()).toContain(what);
  });

  it.each(CLIENTS)('is written by %s for a visitor who has left', async (name) => {
    const what = `${name} was waited for`;
    await application.leave(`/waiting/${name}`, LEAVING_MS);

    expect(written()).not.toContain(what);

    await wait(() => written().includes(what), what);

    expect(written()).toContain(what);
  });
});
