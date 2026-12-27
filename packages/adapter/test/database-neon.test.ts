import { once } from 'node:events';
import { type AddressInfo, connect } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type RawData, WebSocketServer } from 'ws';

import {
  type Answer,
  PIPELINES,
  REQUEST_CONTEXT,
  type RunningApplication,
  startApplication,
  wait,
} from './database-application.ts';
import { type PostgresWire, startPostgresWire } from './postgres-wire.ts';

/**
 * An application on Neon's serverless driver, whose pool keeps its connections in WebSockets: made
 * once, at module scope, as `pg`'s is; under Drizzle; and extended, as `@vercel/postgres` does,
 * which gives it clients of a class of its own once it is made.
 */
const APPLICATION = `
import { Client, neonConfig, Pool } from '@neondatabase/serverless';
import { sql as query } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/neon-serverless';
import { afterResponse } from ${JSON.stringify(REQUEST_CONTEXT)};

neonConfig.wsProxy = () => __PROXY_URL__;
neonConfig.useSecureWebSocket = false;
neonConfig.pipelineConnect = false;

class OwnClient extends Client {
  async own() {
    return (await this.query('select 5 as five')).rows;
  }
}

class OwnPool extends Pool {
  constructor(options) {
    super(options);
    this.Client = OwnClient;
  }
}

let made;
function pools() {
  if (made === undefined) {
    const options = { connectionString: __DATABASE_URL__, max: 2 };
    const pool = new Pool(options);
    const prepared = new Pool(options);
    prepared.on('connect', (client) => {
      client.query('select 6 as six');
    });
    made = { db: drizzle(pool), own: new OwnPool(options), pool, prepared };
  }
  return made;
}

export async function route(pathname) {
  const { db, own, pool, prepared } = pools();
  switch (pathname) {
    case '/query': {
      const { rows } = await pool.query('select 1 as one');
      afterResponse(async () => {
        await pool.query('select 2 as two');
      });
      return rows;
    }
    case '/transaction':
      return (await db.transaction((tx) => tx.execute(query\`select 3 as three\`))).rows;
    case '/own': {
      const client = await own.connect();
      try {
        return await client.own();
      } finally {
        client.release();
      }
    }
    // Once it listens to its connections, a pool sends nothing by HTTP, which would open none.
    case '/prepared': {
      neonConfig.poolQueryViaFetch = true;
      try {
        return (await prepared.query('select 7 as seven')).rows;
      } finally {
        neonConfig.poolQueryViaFetch = false;
      }
    }
  }
}
`;

const IN_TURN = 3;
const AT_ONCE = 4;
/** How many requests ask for a path, in all. */
const REQUESTS = IN_TURN + AT_ONCE;

/** What Neon has before its databases: a WebSocket's messages, carried to PostgreSQL's port. */
async function startProxy(database: number): Promise<WebSocketServer> {
  const proxy = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  proxy.on('connection', (client) => {
    const socket = connect(database, '127.0.0.1');
    client.on('message', (data: RawData) => {
      socket.write(data as Buffer);
    });
    socket.on('data', (data) => {
      client.send(data);
    });
    const end = (): void => {
      client.terminate();
      socket.destroy();
    };
    for (const event of ['close', 'error']) {
      client.on(event, end);
      socket.on(event, end);
    }
  });
  await once(proxy, 'listening');
  return proxy;
}

describe.each(PIPELINES)(
  "module-scope pools of Neon's serverless driver in workerd, through the %s",
  { timeout: 60_000 },
  (pipeline) => {
    let application: RunningApplication | undefined;
    let postgres: PostgresWire;
    let proxy: WebSocketServer;

    beforeAll(async () => {
      postgres = await startPostgresWire();
      proxy = await startProxy(postgres.port);
      const { port } = proxy.address() as AddressInfo;
      application = await startApplication(pipeline, {
        source: APPLICATION,
        drivers: { '@neondatabase/serverless': '@neondatabase/serverless' },
        servers: {
          __DATABASE_URL__: 'postgres://app@database.test/app',
          __PROXY_URL__: `127.0.0.1:${String(port)}/v2`,
        },
      });
    });

    afterAll(async () => {
      try {
        await application?.close();
      } finally {
        proxy.close();
        await postgres.close();
      }
    });

    async function get(pathname: string): Promise<Answer> {
      if (application === undefined) throw new Error('no application');
      return await application.get(pathname);
    }

    /** Has requests ask one after another, and then at once; and each answer it, with `body`. */
    async function expectAnswers(pathname: string, body: unknown): Promise<void> {
      const answers: Answer[] = [];
      for (let asked = 0; asked < IN_TURN; asked += 1) answers.push(await get(pathname));
      const together = Array.from({ length: AT_ONCE }, () => get(pathname));
      answers.push(...(await Promise.all(together)));

      expect(answers).toStrictEqual(answers.map(() => ({ status: 200, body })));
    }

    /** The connections that asked `text`, one for each time it was asked. */
    function askedBy(text: string): number[] {
      return postgres.queries
        .filter((query) => query.text === text)
        .map((query) => query.connection);
    }

    it('serves every request from connections of its own, a transaction and after() included', async () => {
      await expectAnswers('/query', [{ one: 1 }]);
      await expectAnswers('/transaction', [{ three: 3 }]);
      await wait(() => askedBy('select 2 as two').length === REQUESTS, 'the work of after()');
      const connections = new Set(askedBy('select 1 as one'));

      expect(connections.size).toBe(REQUESTS);
      expect(new Set(askedBy('select 2 as two'))).toStrictEqual(connections);
      expect(new Set(askedBy('select 3 as three')).size).toBe(REQUESTS);
      expect(new Set(askedBy('begin '))).toStrictEqual(new Set(askedBy('select 3 as three')));
    });

    it('keeps what is put on a pool: the class of its clients, and what listens to it', async () => {
      await expectAnswers('/own', [{ five: 5 }]);
      await expectAnswers('/prepared', [{ seven: 7 }]);

      const prepared = askedBy('select 6 as six');

      expect(prepared).toHaveLength(REQUESTS);
      expect(new Set(prepared)).toStrictEqual(new Set(askedBy('select 7 as seven')));
    });
  },
);
