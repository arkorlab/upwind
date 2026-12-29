import db from '@stayingupwind/sdk/db';
import type { BetterAuthOptions } from 'better-auth';

import { isProduction } from './environment.ts';
import { tablesOf } from './schema.ts';

/**
 * The database an unconfigured project gets: the one D1 its deployment published.
 *
 * `@stayingupwind/sdk/db` already answers exactly that question — one of a kind, whatever it is
 * called — and answers it the same way for `upwind dev`, for `upwind build` and for a deployed
 * Function. So there is nothing to configure and nothing to name, which is the whole of why
 * authentication can start from an empty project at all.
 *
 * What is here instead of the database itself is three methods that forward to it. Better Auth
 * decides what kind of database it was handed by asking, in order, whether the object has `open`,
 * `close` and `prepare` (a SQLite file) and then whether it has `batch`, `exec` and `prepare` (D1) —
 * and the SDK's export is a stand-in that resolves the moment anything is *asked* of it, including
 * whether it has a property. Handed over directly, the first of those questions would resolve the
 * storage: at module evaluation, which in a Function is before the environment its bindings come
 * from has arrived.
 *
 * Three plain methods answer both questions without touching anything — `open` is absent, the D1
 * three are present — and the storage is reached on the first query instead, where the SDK's own
 * message about what is published belongs. The same shape is what keeps the migration possible:
 * Better Auth refuses to migrate an object that has `updateMany`, which is how it tells a database
 * from an adapter, and this has no such property either.
 *
 * `prepare` and `batch` are what the dialect uses; `exec` is there because the detection above asks
 * for it. A release that reaches for a fourth method finds it missing and says so, which is the
 * failure to want here — the alternative, a stand-in that forwards everything, is the one that
 * resolves storage during detection and takes us back to where this started.
 */

/** As much of Cloudflare's object as Better Auth ever looks for. */
export type ProjectDatabase = Pick<typeof db, 'batch' | 'exec' | 'prepare'>;

type Statement = ReturnType<ProjectDatabase['prepare']>;

/**
 * Building it at module evaluation costs nothing and touches nothing. The three methods close over
 * the SDK's stand-in, which resolves when one of them is *called* — so this is three function
 * objects, made before any request, that between them have not asked about storage.
 */
const DIRECT: ProjectDatabase = {
  prepare: (query) => db.prepare(query),
  batch: async (statements) => db.batch(statements),
  exec: async (query) => db.exec(query),
};

/** The database's own statement behind each one that waits: the only kind it takes in a batch. */
const OWN = new WeakMap<Statement, Statement>();

/** A statement like `own`, which runs once `ready` says so. Preparing and binding ask nothing. */
function waitingStatement(own: Statement, ready: () => Promise<void>): Statement {
  const statement = new Proxy(own, {
    get: (_target, name) => {
      if (name === 'bind') {
        return (...values: unknown[]) => waitingStatement(own.bind(...values), ready);
      }
      const method: unknown = Reflect.get(own, name, own);
      if (typeof method !== 'function') {
        return method;
      }
      return async (...args: unknown[]): Promise<unknown> => {
        await ready();
        return Reflect.apply(method, own, args);
      };
    },
  });
  OWN.set(statement, own);
  return statement;
}

/** The database, each of whose answers waits for `ready`. */
function waiting(ready: () => Promise<void>): ProjectDatabase {
  return {
    prepare: (query) => waitingStatement(DIRECT.prepare(query), ready),
    batch: async <T>(statements: Statement[]) => {
      await ready();
      return DIRECT.batch<T>(statements.map((statement) => OWN.get(statement) ?? statement));
    },
    exec: async (query) => {
      await ready();
      return DIRECT.exec(query);
    },
  };
}

/**
 * The project's database for an auth instance with these options, which outside production has the
 * tables they need made before it answers anything (`schema.ts`).
 */
export function projectDatabase(options: BetterAuthOptions): ProjectDatabase {
  return isProduction() ? DIRECT : waiting(tablesOf({ ...options, database: DIRECT }));
}
