import { UPWIND_AUTH_BASE_PATH } from '@stayingupwind/core/paas';
import type { BetterAuthOptions } from 'better-auth';
import { toNextJsHandler } from 'better-auth/next-js';
import { username } from 'better-auth/plugins';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

import { defineAuth } from '../src/index.ts';
import { toNextHandler } from '../src/next.ts';
import { MemoryD1, publish } from './d1.ts';

/**
 * The tables of the database upwind chose for a project, which whatever asks for them first finds
 * there, outside production.
 */

const ORIGIN = 'http://localhost';
const OWN_PATH = '/api/auth';
const TABLES = ['account', 'session', 'user', 'verification'];
const NEW_USER = { email: 'one@example.com', name: 'One', password: 'a long password' };

/** A project's config that names no database. */
function config(options: BetterAuthOptions = {}): BetterAuthOptions {
  return {
    baseURL: ORIGIN,
    emailAndPassword: { enabled: true },
    logger: { disabled: true },
    ...options,
  };
}

function signUp(basePath: string): Request {
  return new Request(`${ORIGIN}${basePath}/sign-up/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify(NEW_USER),
  });
}

describe('the tables of the database upwind chose', () => {
  /** What signs a user up, through one of the ways an application has to its auth instance. */
  type SigningUp = () => Promise<unknown>;

  const database = new MemoryD1();
  const unpublish = publish(database);

  afterEach(() => {
    database.clear();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  afterAll(unpublish);

  it.each<[string, SigningUp]>([
    [
      'the route upwind writes',
      async () => {
        const { POST: answer } = toNextHandler({ auth: defineAuth(config()) });
        return answer(signUp(UPWIND_AUTH_BASE_PATH));
      },
    ],
    [
      'a route of the project’s own',
      async () => {
        const auth = defineAuth(config({ basePath: OWN_PATH }));
        const { POST: answer } = toNextJsHandler(auth);
        return answer(signUp(OWN_PATH));
      },
    ],
    [
      'such a route with the checks of upwind’s',
      async () => {
        const auth = defineAuth(config({ basePath: OWN_PATH }));
        const { POST: answer } = toNextHandler({ auth }, { basePath: OWN_PATH });
        return answer(signUp(OWN_PATH));
      },
    ],
    ['auth.api', async () => defineAuth(config()).api.signUpEmail({ body: NEW_USER })],
    [
      'the context',
      async () => {
        const { internalAdapter } = await defineAuth(config()).$context;
        const { email, name } = NEW_USER;
        return internalAdapter.createUser({ email, name }, { method: 'admin' });
      },
    ],
  ])('are there for %s, though nothing asked before it', async (_way, signingUp) => {
    await signingUp();

    expect(database.tables()).toStrictEqual(TABLES);
    expect(database.answer('select email from user', [])).toMatchObject({
      results: [{ email: NEW_USER.email }],
    });
  });

  it('are made once, for however many ask at once', async () => {
    const prepare = vi.spyOn(database, 'prepare');
    const auth = defineAuth(config());
    const users = ['one', 'two', 'three'].map(async (name) =>
      auth.api.signUpEmail({ body: { ...NEW_USER, email: `${name}@example.com` } }),
    );
    await Promise.all(users);

    expect(
      prepare.mock.calls.filter(([sql]) => sql.startsWith('create table "user"')),
    ).toHaveLength(1);
  });

  it('are made by one copy of this package at a time', async () => {
    // A development server evaluates `auth.ts` for its pages and again for its proxy.
    vi.resetModules();
    const { defineAuth: another } = await import('../src/index.ts');
    const [first, second] = [defineAuth(config()), another(config())];
    await Promise.all([
      first.api.signUpEmail({ body: NEW_USER }),
      second.api.signUpEmail({ body: { ...NEW_USER, email: 'two@example.com' } }),
    ]);

    expect(another).not.toBe(defineAuth);
    expect(database.answer('select count(*) as users from user', [])).toMatchObject({
      results: [{ users: 2 }],
    });
  });

  it('are brought up to date for a plugin the project has added since', async () => {
    await defineAuth(config()).api.signUpEmail({ body: NEW_USER });
    const auth = defineAuth(config({ plugins: [username()] }));
    const answer = await auth.handler(signUp(UPWIND_AUTH_BASE_PATH));

    // Refused for the address, which it looked for in the table with the plugin's columns.
    expect(answer.status).toBe(422);
    expect(database.answer('select username from user', [])).toMatchObject({
      results: [{ username: null }],
    });
  });

  it('are made at the next request, where the first one found no storage', async () => {
    const auth = defineAuth(config());
    database.down = true;

    await expect(auth.api.signUpEmail({ body: NEW_USER })).rejects.toThrow('not up yet');

    database.down = false;
    await auth.api.signUpEmail({ body: NEW_USER });

    expect(database.tables()).toStrictEqual(TABLES);
  });

  it('are left to the deployment in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const auth = defineAuth(config({ secret: 'a key of the project’s own, for this test' }));

    await expect(auth.api.signUpEmail({ body: NEW_USER })).rejects.toThrow(
      /schema|no such table/iu,
    );
    expect(database.tables()).toStrictEqual([]);
  });

  it('are the project’s to make in a database it names', async () => {
    const own = new MemoryD1();
    const auth = defineAuth({ ...config(), database: own });

    await expect(auth.api.signUpEmail({ body: NEW_USER })).rejects.toThrow(
      /schema|no such table/iu,
    );
    expect([own.tables(), database.tables()]).toStrictEqual([[], []]);
  });
});
