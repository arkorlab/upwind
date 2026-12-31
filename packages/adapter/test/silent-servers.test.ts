import { once } from 'node:events';
import { type AddressInfo, createServer, type Server, type Socket } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type RunningApplication, startApplication } from './database-application.ts';

/**
 * An application whose server takes its connections and says nothing: what each of its clients gives
 * up with, after as long as the application allows, is what it gives up with on Node.js. One that
 * went on waiting would have the request wait with it.
 */

const LATE_MS = 200;

const APPLICATION = `
import Redis from 'ioredis';
import mariadb from 'mariadb';
import { MongoClient } from 'mongodb';
import mysql from 'mysql2/promise';
import nodemailer from 'nodemailer';
import pg from 'pg';
import { createClient } from 'redis';
import WebSocket from 'ws';

const { hostname: host, port: at } = new URL(__SILENT_URL__);
const port = Number(at);
const late = ${String(LATE_MS)};

const pool = new pg.Pool({ host, port, user: 'a', connectionTimeoutMillis: late });
const mysqlPool = mysql.createPool({ host, port, user: 'a', connectTimeout: late });
const mongo = new MongoClient(\`mongodb://\${host}:\${port}\`, {
  serverSelectionTimeoutMS: late,
  connectTimeoutMS: late,
});
const mail = nodemailer.createTransport({ host, port, greetingTimeout: late });

const routes = {
  pg: () => new pg.Client({ host, port, user: 'a', connectionTimeoutMillis: late }).connect(),
  'pg pool': () => pool.query('select 1'),
  mysql2: () => mysqlPool.query('select 1'),
  mariadb: () => mariadb.createConnection({ host, port, user: 'a', connectTimeout: late }),
  mongodb: () => mongo.db('a').collection('a').findOne(),
  redis: async () => {
    const socket = { host, port, socketTimeout: late, reconnectStrategy: false };
    const client = createClient({ socket });
    client.on('error', () => {});
    await client.connect();
  },
  ioredis: async () => {
    const options = { connectTimeout: late, commandTimeout: late, retryStrategy: () => null };
    const redis = new Redis({ host, port, lazyConnect: true, ...options });
    redis.on('error', () => {});
    await redis.connect();
  },
  nodemailer: () => mail.sendMail({ from: 'a@a.test', to: 'b@b.test', text: 'x' }),
  ws: () =>
    new Promise((resolve, reject) => {
      const socket = new WebSocket(\`ws://\${host}:\${port}\`, { handshakeTimeout: late });
      socket.on('open', resolve);
      socket.on('error', reject);
    }),
};

export const route = async (pathname) => {
  try {
    return { answered: await routes[decodeURIComponent(pathname.slice(1))]() };
  } catch (error) {
    // Some say how long they have waited, and mariadb names its connection first.
    return error.message.replace(/^\\(conn[^)]*\\) /, '').replace(/ after \\d+ ?ms$/, '');
  }
};
`;

/** What each says on Node.js. */
const GIVEN_UP = [
  ['pg', 'timeout expired'],
  ['pg pool', 'Connection terminated due to connection timeout'],
  ['mysql2', 'connect ETIMEDOUT'],
  ['mariadb', 'Connection timeout: failed to create socket'],
  ['mongodb', 'Server selection timed out'],
  ['redis', "Socket timeout timeout. Expecting data, but didn't receive any in 200ms."],
  ['ioredis', 'Connection is closed.'],
  ['nodemailer', 'Greeting never received'],
  ['ws', 'Opening handshake has timed out'],
] as const;

describe('clients of a server that says nothing', () => {
  const sockets = new Set<Socket>();
  let server: Server | undefined;
  let application: RunningApplication | undefined;

  beforeAll(async () => {
    server = createServer((socket) => {
      sockets.add(socket.on('error', () => socket.destroy()).resume());
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    application = await startApplication('app bundle', {
      source: APPLICATION,
      drivers: {
        ioredis: 'ioredis',
        mariadb: 'mariadb',
        mongodb: 'mongodb',
        mysql2: 'mysql2',
        nodemailer: 'nodemailer',
        pg: 'pg',
        redis: 'redis',
        ws: 'ws',
      },
      servers: { __SILENT_URL__: `tcp://127.0.0.1:${String(port)}` },
    });
  });

  afterAll(async () => {
    await application?.close();
    for (const socket of sockets) socket.destroy();
    server?.close();
  });

  it.each(GIVEN_UP)('%s gives up in time', async (client, message) => {
    const answer = await application?.get(`/${encodeURIComponent(client)}`);

    expect(answer?.body).toBe(message);
  });
});
