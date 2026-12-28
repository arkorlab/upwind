import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  type Answer,
  REQUEST_CONTEXT,
  type RunningApplication,
  startApplication,
  wait,
} from './database-application.ts';
import { type MongodbWire, startMongodbWire } from './mongodb-wire.ts';
import { type MysqlWire, startMysqlWire } from './mysql-wire.ts';
import { type RedisWire, startRedisWire } from './redis-wire.ts';

/**
 * An application as one written for Node.js has it, on MySQL, MongoDB and Redis: each driver's
 * client made once, at module scope. That is `clients()` here, which the first request calls, as a
 * Function evaluates the application's modules in the first request that needs them.
 *
 * Its drivers are CommonJS, so that the build has the Function's own bundle carry them.
 */
const APPLICATION = `
import { promisify } from 'node:util';
import { sql as query } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/mysql2';
import ioredis from 'ioredis';
import mariadb from 'mariadb';
import mariadbCallback from 'mariadb/callback';
import mongodb from 'mongodb';
import mysql from 'mysql2';
import mysqlPromise from 'mysql2/promise';
import sequelize from 'sequelize-pool';
import tarn from 'tarn';
import { afterResponse } from ${JSON.stringify(REQUEST_CONTEXT)};

function mysqlClients() {
  const pool = mysql.createPool(__MYSQL_URL__);
  // How an application prepares each session.
  pool.on('connection', (connection) => connection.query('set time_zone = "+00:00"'));
  return { pool, db: drizzle(pool), promised: mysqlPromise.createPool(__MYSQL_URL__) };
}

function mariadbClients() {
  const { hostname: host, port, username: user } = new URL(__MYSQL_URL__);
  const options = { host, port: Number(port), user, database: 'app' };
  const heard = [];
  const pool = mariadb.createPool(options);
  pool.on('connection', () => heard.push('connection'));
  return { pool, heard, called: mariadbCallback.createPool(options) };
}

/** What Sequelize keeps the connections of any database in. */
function sequelizePool() {
  let opened = 0;
  return new sequelize.Pool({
    name: 'connections',
    create: async () => ({ id: (opened += 1) }),
    destroy: async () => {},
    validate: () => true,
    max: 1,
    min: 0,
  });
}

/** What knex keeps the connections of any database in: of a class of its own. */
function knexPool() {
  let opened = 0;
  class KnexPool extends tarn.Pool {}
  const pool = new KnexPool({
    create: async () => ({ id: (opened += 1) }),
    destroy: async () => {},
    validate: () => true,
    max: 1,
    min: 0,
  });
  const heard = [];
  pool.on('createSuccess', () => heard.push('opened'));
  return { pool, heard };
}

function mongodbClients() {
  const client = new mongodb.MongoClient(__MONGODB_URL__, { monitorCommands: true });
  const heard = [];
  client.on('commandStarted', ({ commandName }) => heard.push(commandName));
  client.on('topologyDescriptionChanged', () => heard.push('topologyDescriptionChanged'));
  return { client, items: client.db().collection('items'), heard };
}

function redisClients() {
  const { Cluster, Redis } = ioredis;
  const heard = [];
  const listening = (client) => client.on('error', (error) => heard.push(String(error)));
  const kept = listening(new Redis(__REDIS_URL__)).on('ready', () => heard.push('ready'));
  kept.defineCommand('twice', { numberOfKeys: 1, lua: 'return { KEYS[1], KEYS[1] }' });
  const selected = listening(new Redis(__REDIS_URL__));
  const { hostname: host, port } = new URL(__REDIS_URL__);
  return {
    kept,
    heard,
    // On another database from here on, which no later request asks for.
    selected,
    selecting: selected.select(2),
    '/ioredis-duplicate': listening(kept.duplicate()),
    '/ioredis-moved': listening(new Redis(__REDIS_URL__)),
    lazy: listening(new Redis(__REDIS_URL__, { lazyConnect: true })),
    closed: listening(new Redis(__REDIS_URL__, { lazyConnect: true })),
    '/ioredis-cluster': listening(new Cluster([{ host, port: Number(port) }])),
  };
}

let made;
function clients() {
  made ??= {
    mysql: mysqlClients(),
    mariadb: mariadbClients(),
    sequelize: sequelizePool(),
    knex: knexPool(),
    mongodb: mongodbClients(),
    redis: redisClients(),
  };
  return made;
}

async function mysqlRoute(pathname, { db, pool, promised }) {
  switch (pathname) {
    case '/mysql': {
      const direct = await promisify(pool.query).call(pool, 'select 1 as one');
      const [drizzled] = await db.execute(query\`select 2 as two\`);
      afterResponse(async () => {
        await pool.promise().query('select 3 as three');
      });
      return [...direct, ...drizzled];
    }
    case '/mysql-promise': {
      const connection = await promised.getConnection();
      try {
        const [rows] = await connection.query('select 4 as four');
        return rows;
      } finally {
        connection.release();
      }
    }
    case '/mysql-transaction': {
      const [rows] = await db.transaction((tx) => tx.execute(query\`select 5 as five\`));
      return rows;
    }
  }
}

async function mariadbRoute(pathname, { called, heard, pool }) {
  switch (pathname) {
    case '/mariadb': {
      const [direct] = await pool.query('select 6 as six');
      const connection = await pool.getConnection();
      await connection.beginTransaction();
      const [transacted] = await connection.query('select 7 as seven');
      await connection.commit();
      await connection.release();
      return [direct, transacted];
    }
    case '/mariadb-callback': {
      const [row] = await promisify(called.query).call(called, 'select 8 as eight');
      return row;
    }
    case '/mariadb-heard':
      return heard;
  }
}

async function sequelizeRoute(pool) {
  const first = await pool.acquire();
  const { size, using } = pool;
  pool.release(first);
  const second = await pool.acquire();
  return { id: second.id, kept: first === second, size, using };
}

async function knexRoute(pathname, { heard, pool }) {
  const first = await pool.acquire().promise;
  const used = pool.numUsed();
  pool.release(first);
  if (pathname === '/knex-destroy') {
    const free = pool.numFree();
    await pool.destroy();
    return { used, free, left: pool.numFree() };
  }
  const second = await pool.acquire().promise;
  return { id: second.id, kept: first === second, used, opened: heard.length };
}

async function mongodbRoute(pathname, { client, heard, items }) {
  const _id = crypto.randomUUID();
  switch (pathname) {
    case '/mongodb':
      await items.insertOne({ _id, of: pathname });
      return (await items.findOne({ _id })).of;
    case '/mongodb-bulk': {
      // Made before anything has connected in this request.
      const bulk = items.initializeOrderedBulkOp();
      bulk.insert({ of: pathname });
      bulk.insert({ of: pathname });
      return (await bulk.execute()).insertedCount;
    }
    case '/mongodb-transaction':
      return await client.withSession((session) =>
        session.withTransaction(async () => {
          await items.insertOne({ _id, of: pathname }, { session });
          return (await items.findOne({ _id }, { session })).of;
        }),
      );
    case '/mongodb-heard':
      return heard.splice(0);
  }
}

async function redisRoute(pathname, clients) {
  const { closed, heard, kept, lazy, selected, selecting } = clients;
  switch (pathname) {
    case '/ioredis': {
      const { status } = kept;
      await kept.set(pathname, 'its value');
      afterResponse(async () => {
        await kept.get('after ' + pathname);
      });
      // With the command the application defined.
      return { status, answers: await kept.pipeline().get(pathname).twice(pathname).exec() };
    }
    case '/ioredis-selected':
      await selecting;
      return await selected.get(pathname);
    case '/ioredis-lazy': {
      const { status } = lazy;
      if (status === 'wait') await lazy.connect();
      return [status, await lazy.ping()];
    }
    case '/ioredis-closed': {
      await closed.connect();
      try {
        return await closed.ping();
      } finally {
        closed.disconnect();
      }
    }
    case '/ioredis-moving':
      return await clients['/ioredis-moved'].select(3);
    case '/ioredis-heard':
      return heard;
    default: {
      const client = clients[pathname];
      await client.set(pathname, 'its value');
      return await client.get(pathname);
    }
  }
}

export async function route(pathname) {
  const { knex, mariadb, mongodb, mysql, redis, sequelize } = clients();
  const [, database] = pathname.split(/[/-]/u);
  switch (database) {
    case 'ioredis':
      return await redisRoute(pathname, redis);
    case 'knex':
      return await knexRoute(pathname, knex);
    case 'mariadb':
      return await mariadbRoute(pathname, mariadb);
    case 'mongodb':
      return await mongodbRoute(pathname, mongodb);
    case 'mysql':
      return await mysqlRoute(pathname, mysql);
    case 'sequelize':
      return await sequelizeRoute(sequelize);
  }
}
`;

const DRIVERS = {
  ioredis: 'ioredis',
  mariadb: 'mariadb',
  mongodb: 'mongodb',
  mysql2: 'mysql2',
  'sequelize-pool': 'sequelize-pool',
  tarn: 'tarn',
};

const IN_TURN = 3;
const AT_ONCE = 4;
/** How many requests ask for a path, in all. */
const REQUESTS = IN_TURN + AT_ONCE;

interface Recorded {
  readonly connection: number;
}

/** The connections that asked what `matches`, each once. */
function connectionsOf<T extends Recorded>(
  recorded: readonly T[],
  matches: (asked: T) => boolean,
): Set<number> {
  return new Set(recorded.filter((asked) => matches(asked)).map(({ connection }) => connection));
}

describe(
  'module-scope clients of MySQL, MongoDB and ioredis in workerd',
  { timeout: 60_000 },
  () => {
    let application: RunningApplication | undefined;
    let mongodb: MongodbWire;
    let mysql: MysqlWire;
    let redis: RedisWire;

    beforeAll(async () => {
      mongodb = await startMongodbWire();
      mysql = await startMysqlWire();
      redis = await startRedisWire();
      application = await startApplication('app bundle', {
        source: APPLICATION,
        drivers: DRIVERS,
        servers: {
          __MONGODB_URL__: `mongodb://127.0.0.1:${String(mongodb.port)}/app`,
          __MYSQL_URL__: `mysql://app@127.0.0.1:${String(mysql.port)}/app`,
          __REDIS_URL__: `redis://127.0.0.1:${String(redis.port)}`,
        },
      });
    });

    afterAll(async () => {
      try {
        await application?.close();
      } finally {
        await Promise.all([mongodb, mysql, redis].map((server) => server.close()));
      }
    });

    async function get(pathname: string): Promise<Answer> {
      if (application === undefined) throw new Error('no application');
      return await application.get(pathname);
    }

    /**
     * Has requests ask for `pathname` one after another, the second of which is the one that
     * reached the connections of the first, and then at once; and each answer it, with `body`.
     */
    async function expectAnswers(pathname: string, body: unknown): Promise<void> {
      const answers: Answer[] = [];
      for (let turn = 0; turn < IN_TURN; turn += 1) answers.push(await get(pathname));
      answers.push(...(await Promise.all(Array.from({ length: AT_ONCE }, () => get(pathname)))));

      expect(answers).toStrictEqual(
        Array.from({ length: REQUESTS }, () => ({ status: 200, body })),
      );
    }

    /** The connections that asked the MySQL server for `text`. */
    function mysqlConnections(text: string): Set<number> {
      return connectionsOf(mysql.statements, (asked) => asked.text === text);
    }

    /** The connections that sent `command` to the Redis server. */
    function redisConnections(command: string): Set<number> {
      return connectionsOf(redis.commands, (sent) => sent.command.join(' ') === command);
    }

    /** Has requests ask for `pathname`, each of which reads its key in `database`. */
    async function expectDatabase(pathname: string, database: number, body: string): Promise<void> {
      await expectAnswers(pathname, body);
      const connections = redisConnections(`GET ${pathname}`);
      const there = redisConnections(`SELECT ${String(database)}`);

      expect(connections.size).toBe(REQUESTS);
      expect([...connections].filter((connection) => !there.has(connection))).toStrictEqual([]);
    }

    it("serves each request of mysql2's pool from a connection of its own, after() included", async () => {
      await expectAnswers('/mysql', [{ one: 1 }, { two: 2 }]);
      await wait(
        () => mysqlConnections('select 3 as three').size === REQUESTS,
        'the after() queries',
      );
      const connections = mysqlConnections('select 1 as one');

      expect(connections.size).toBe(REQUESTS);
      // Drizzle's query, and what the request ran once it had answered.
      expect(mysqlConnections('select 2 as two')).toStrictEqual(connections);
      expect(mysqlConnections('select 3 as three')).toStrictEqual(connections);
      // The application's listener prepares the session of each.
      expect(mysqlConnections('set time_zone = "+00:00"')).toStrictEqual(connections);
    });

    it('serves mysql2/promise, and a transaction on one connection', async () => {
      await expectAnswers('/mysql-promise', [{ four: 4 }]);
      await expectAnswers('/mysql-transaction', [{ five: 5 }]);
      const connections = mysqlConnections('select 5 as five');

      expect(mysqlConnections('select 4 as four').size).toBe(REQUESTS);
      expect(connections.size).toBe(REQUESTS);
      expect(mysqlConnections('begin')).toStrictEqual(connections);
      expect(mysqlConnections('commit')).toStrictEqual(connections);
    });

    it("serves mariadb's pools, which open the connections that are asked for", async () => {
      const before = mysql.connections();
      await expectAnswers('/mariadb', [{ six: 6 }, { seven: 7 }]);

      expect(mysql.connections() - before).toBe(REQUESTS);
      expect(mysqlConnections('select 7 as seven')).toStrictEqual(
        mysqlConnections('select 6 as six'),
      );
      // Each is told to the application's own pool, where its listener is.
      await expect(get('/mariadb-heard')).resolves.toStrictEqual({
        status: 200,
        body: Array.from({ length: REQUESTS }, () => 'connection'),
      });

      await expectAnswers('/mariadb-callback', { eight: 8 });

      expect(mysqlConnections('select 8 as eight').size).toBe(REQUESTS);
    });

    it('serves the pool Sequelize keeps its connections in', async () => {
      const answers = [await get('/sequelize'), await get('/sequelize')];

      // One connection, of which there may be one at a time, in each request.
      expect(answers.map(({ body }) => body)).toStrictEqual([
        { id: 1, kept: true, size: 1, using: 1 },
        { id: 2, kept: true, size: 1, using: 1 },
      ]);
    });

    it('serves the pool knex keeps its connections in', async () => {
      const answers = [
        await get('/knex'),
        await get('/knex'),
        await get('/knex-destroy'),
        await get('/knex-destroy'),
      ];

      expect(answers.map(({ body }) => body)).toStrictEqual([
        // One connection, of which there may be one at a time, in each request; and each is told to
        // the application's own pool, where its listener is.
        { id: 1, kept: true, used: 1, opened: 1 },
        { id: 2, kept: true, used: 1, opened: 2 },
        // A request that ends the pool ends its own.
        { used: 1, free: 1, left: 0 },
        { used: 1, free: 1, left: 0 },
      ]);
    });

    it("serves each request of mongodb's client from connections of its own", async () => {
      await expectAnswers('/mongodb', '/mongodb');
      const inserted = connectionsOf(mongodb.operations, ({ name }) => name === 'insert');

      expect(inserted.size).toBe(REQUESTS);
      expect(connectionsOf(mongodb.operations, ({ name }) => name === 'find')).toStrictEqual(
        inserted,
      );

      // The commands of every request, and nothing of how each found its server.
      const { body } = await get('/mongodb-heard');

      expect(new Set(body as string[])).toStrictEqual(new Set(['find', 'insert']));
      expect(body).toHaveLength(2 * REQUESTS);
    });

    it("begins a bulk operation before a request has connected, and commits a request's transaction", async () => {
      await expectAnswers('/mongodb-bulk', 2);
      await expectAnswers('/mongodb-transaction', '/mongodb-transaction');
      const committed = connectionsOf(
        mongodb.operations,
        ({ name }) => name === 'commitTransaction',
      );

      expect(committed.size).toBe(REQUESTS);
      expect(
        connectionsOf(
          mongodb.operations,
          ({ inTransaction, name }) => inTransaction && name === 'insert',
        ),
      ).toStrictEqual(committed);
    });

    it("serves each request of ioredis's client from a connection of its own, after() included", async () => {
      const answers = [
        [null, 'its value'],
        [null, 'OK'],
      ];
      await expectAnswers('/ioredis', { status: 'ready', answers });
      await wait(
        () => redisConnections('GET after /ioredis').size === REQUESTS,
        'the after() commands',
      );
      const connections = redisConnections('SET /ioredis its value');

      expect(connections.size).toBe(REQUESTS);
      expect(redisConnections('GET /ioredis')).toStrictEqual(connections);
      expect(redisConnections('GET after /ioredis')).toStrictEqual(connections);
      expect(redisConnections('EVAL return { KEYS[1], KEYS[1] } 1 /ioredis')).toStrictEqual(
        connections,
      );

      // The application's client hears of each connection, and of no error.
      const { body } = await get('/ioredis-heard');

      expect(new Set(body as string[])).toStrictEqual(new Set(['ready']));
    });

    it('serves an ioredis client as the application left it: on a database, a duplicate, not connected yet', async () => {
      await expectDatabase('/ioredis-selected', 2, '');
      await expectAnswers('/ioredis-duplicate', 'its value');

      await expect(get('/ioredis-lazy')).resolves.toStrictEqual({
        status: 200,
        body: ['wait', 'PONG'],
      });
      // Connected by that request, it is to the next as well.
      await expect(get('/ioredis-lazy')).resolves.toStrictEqual({
        status: 200,
        body: ['ready', 'PONG'],
      });
    });

    it('serves an ioredis client on the database a later request selected', async () => {
      await expect(get('/ioredis-moving')).resolves.toStrictEqual({ status: 200, body: 'OK' });

      await expectDatabase('/ioredis-moved', 3, 'its value');
    });

    it('serves an ioredis client that each request connects and then disconnects', async () => {
      const before = redisConnections('PING').size;
      await expectAnswers('/ioredis-closed', 'PONG');

      expect(redisConnections('PING').size - before).toBe(REQUESTS);
    });

    it("serves ioredis's cluster", async () => {
      await expectAnswers('/ioredis-cluster', 'its value');

      expect(redisConnections('SET /ioredis-cluster its value').size).toBe(REQUESTS);
    });
  },
);
