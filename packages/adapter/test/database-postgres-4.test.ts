import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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
 * An application as one written for Node.js has it, on release 4 of postgres.js: its client made
 * once, at module scope, and Drizzle over it. That is `clients()` here, which the first request
 * calls, as a Function evaluates the application's modules in the first request that needs them.
 */
const APPLICATION = `
import { sql as query } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { afterResponse } from ${JSON.stringify(REQUEST_CONTEXT)};

let made;
function clients() {
  if (made === undefined) {
    const sql = postgres(__DATABASE_URL__, { max: 2 });
    made = {
      sql,
      db: drizzle(sql),
      // A method kept apart from the client it was read from.
      unsafe: sql.unsafe,
      // TLS preferred, which the server declines.
      preferred: postgres(__DATABASE_URL__ + '?sslmode=prefer', { max: 1 }),
    };
  }
  return made;
}

export async function route(pathname) {
  const { db, preferred, sql, unsafe } = clients();
  switch (pathname) {
    case '/query': {
      const rows = await db.execute(query\`select 1 as one\`);
      afterResponse(async () => {
        await sql\`select 2 as two\`;
      });
      return [...rows];
    }
    case '/transaction':
      return [...(await db.transaction((tx) => tx.execute(query\`select 3 as three\`)))];
    case '/types':
      return [...(await sql\`select list as words\`)];
    case '/unsafe':
      return [...(await unsafe('select 4 as four'))];
    case '/reserve': {
      const reserved = await sql.reserve();
      try {
        const [other] = await sql\`select 6 as six\`;
        return [...(await reserved\`select 5 as five\`), other];
      } finally {
        reserved.release();
      }
    }
    case '/prefer':
      return [...(await preferred\`select 7 as seven\`)];
  }
}
`;

const IN_TURN = 3;
const AT_ONCE = 4;
/** How many requests ask for a path, in all. */
const REQUESTS = IN_TURN + AT_ONCE;

describe.each(PIPELINES)(
  'module-scope clients of postgres.js 4 in workerd, through the %s',
  { timeout: 60_000 },
  (pipeline) => {
    let application: RunningApplication | undefined;
    let postgres: PostgresWire;

    beforeAll(async () => {
      postgres = await startPostgresWire();
      application = await startApplication(pipeline, {
        source: APPLICATION,
        drivers: { postgres: 'postgres-4' },
        servers: { __DATABASE_URL__: `postgres://app@127.0.0.1:${String(postgres.port)}/app` },
      });
    });

    afterAll(async () => {
      try {
        await application?.close();
      } finally {
        await postgres.close();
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

    /** The connections that asked for `text`. */
    function connections(text: string): Set<number> {
      const asked = postgres.queries.filter((query) => query.text === text);
      return new Set(asked.map(({ connection }) => connection));
    }

    it('serves every request from connections of its own, a transaction and after() included', async () => {
      await expectAnswers('/query', [{ one: 1 }]);
      await wait(() => connections('select 2 as two').size === REQUESTS, 'the after() queries');

      expect(connections('select 1 as one').size).toBe(REQUESTS);
      expect(connections('select 2 as two')).toStrictEqual(connections('select 1 as one'));

      await expectAnswers('/transaction', [{ three: 3 }]);

      expect(connections('select 3 as three').size).toBe(REQUESTS);
      expect(connections('commit')).toStrictEqual(connections('select 3 as three'));
    });

    it("asks for the database's own types once, for every request", async () => {
      await expectAnswers('/types', [{ words: ['a', 'b'] }]);

      expect(postgres.queries.filter(({ text }) => text.includes('pg_type'))).toHaveLength(1);
    });

    it('serves a kept method, a reservation and preferred TLS', async () => {
      await expectAnswers('/unsafe', [{ four: 4 }]);
      await expectAnswers('/reserve', [{ five: 5 }, { six: 6 }]);
      await expectAnswers('/prefer', [{ seven: 7 }]);

      expect(connections('select 4 as four').size).toBe(REQUESTS);
    });
  },
);
