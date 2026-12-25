import type { BetterAuthOptions } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';

/**
 * The tables, created once, in the one case where creating them is upwind's business.
 *
 * Better Auth ships a migration it can run itself, and a project would ordinarily run it from the
 * CLI. That step is exactly the kind of thing this package exists to remove: a developer who has
 * written `auth.ts` and pressed sign-in should not be met by a message about a table that does not
 * exist, in a database they never chose, on the first run of a project that has nothing in it yet.
 *
 * So it runs, and only here:
 *
 * - **not in production.** A deployed Function issuing DDL on its first request is a deployment
 *   that changes its own schema at a moment nobody picked; migrations there belong to whatever
 *   deploys it.
 * - **not in a database the project configured.** One named in `auth.ts` may be one a team shares,
 *   and upwind has no standing to create tables in it — that project runs Better Auth's migration
 *   itself.
 *
 * What waits for it is the database itself (`database.ts`), so whatever asks it first is what has the
 * tables made: the route upwind writes, a handler the project mounts at a path of its own, or
 * `auth.api` in a page nobody signed in before. A route that saw to it would leave the others
 * without.
 */

/**
 * Where a process keeps its latest migration. On the global object, since a development server
 * evaluates `auth.ts` for its pages and once more for its proxy, each time with a copy of this module:
 * two at once would both create the same table, and one of them would fail.
 */
const LATEST = Symbol.for('upwind.auth.migration@1');

/** Do `work` once `before` is over, however it ended. */
async function after(before: Promise<void> | undefined, work: () => Promise<void>): Promise<void> {
  await Promise.allSettled([before]);
  await work();
}

async function migrate(options: BetterAuthOptions): Promise<void> {
  const { runMigrations } = await getMigrations(options);
  await runMigrations();
}

/**
 * What creates the tables of an auth instance: once however often it is called, and awaited by
 * every query that arrives while it is going, because the alternative is one that asks a table it has
 * not come to yet.
 *
 * Once per instance rather than per database, because the tables are the ones its plugins need, and
 * an `auth.ts` that is edited under a running `upwind dev` is a new instance over the same database.
 *
 * A failure belongs to the attempt rather than to the process, and the next query makes another: a
 * dev server started before its storage was ready would otherwise have to be restarted to get past
 * one bad moment.
 */
export function tablesOf(options: BetterAuthOptions): () => Promise<void> {
  let made: Promise<void> | undefined;
  const make = async (): Promise<void> => {
    const shared = globalThis as { [LATEST]?: Promise<void> };
    const turn = after(shared[LATEST], async () => migrate(options));
    shared[LATEST] = turn;
    try {
      await turn;
    } catch (error) {
      made = undefined;
      throw error;
    }
  };
  return async () => {
    made ??= make();
    await made;
  };
}
