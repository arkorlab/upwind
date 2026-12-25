import {
  AUTH_SECRET_ENVS,
  UPWIND_AUTH_BASE_PATH,
  UPWIND_AUTH_LOCAL_DEV_ENV,
  UPWIND_AUTH_SECRET_ENV,
} from '@stayingupwind/core/paas';
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { toNextJsHandler } from 'better-auth/next-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { defineAuth } from '../src/index.ts';
import { toNextHandler } from '../src/next.ts';

/**
 * Outside development, nothing signs or reads a session with a key nobody chose, whichever way it is
 * asked, and evaluating `auth.ts` says nothing about it.
 *
 * With Better Auth itself behind every case, in a run it takes for a test, where it would accept any
 * key at all: what refuses here is this package's own.
 */

const NO_KEY = 'this run has no key to sign sessions with';
const SESSION_URL = `http://localhost${UPWIND_AUTH_BASE_PATH}/get-session`;

/** A project's config, over a database that needs nothing running. */
function config(options: BetterAuthOptions = {}): BetterAuthOptions {
  return {
    baseURL: 'http://localhost',
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    emailAndPassword: { enabled: true },
    ...options,
  };
}

describe('an auth instance with no key', () => {
  /** One way an application asks its auth instance for something. */
  type Asking = (auth: ReturnType<typeof defineAuth>) => Promise<unknown>;

  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv(UPWIND_AUTH_LOCAL_DEV_ENV, undefined);
    vi.stubEnv(UPWIND_AUTH_SECRET_ENV, undefined);
    for (const name of AUTH_SECRET_ENVS) {
      vi.stubEnv(name, undefined);
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it.each<[string, Asking]>([
    ['auth.api', async (auth) => auth.api.getSession({ headers: new Headers() })],
    ['its handler', async (auth) => auth.handler(new Request(SESSION_URL))],
    [
      'a route of its own',
      async (auth) => {
        const { GET: answer } = toNextJsHandler(auth);
        return answer(new Request(SESSION_URL));
      },
    ],
    ['its context', async (auth) => auth.$context],
  ])('gives the reason to whatever asks through %s', async (_way, ask) => {
    const auth = defineAuth(config());

    await expect(ask(auth)).rejects.toThrow(NO_KEY);
  });

  it('gives it as the answer of the route upwind writes', async () => {
    const { GET: ask } = toNextHandler({ auth: defineAuth(config()) });
    const answer = await ask(new Request(SESSION_URL));

    expect(answer.status).toBe(500);
    expect(answer.headers.get('cache-control')).toBe('no-store');
    await expect(answer.text()).resolves.toContain(NO_KEY);
  });

  it('says nothing while the config is evaluated, which a build does with no key', async () => {
    const unhandled = vi.fn<(reason: unknown) => void>();
    const printed = vi.spyOn(console, 'error').mockImplementation(vi.fn());
    process.on('unhandledRejection', unhandled);
    defineAuth(config());
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    process.off('unhandledRejection', unhandled);

    expect(unhandled).not.toHaveBeenCalled();
    expect(printed).not.toHaveBeenCalled();
  });

  it('still says what the project configured, as a migration tool reads it', () => {
    const { options, api } = defineAuth(config({ appName: 'shop' }));

    expect(options).toMatchObject({ appName: 'shop', basePath: UPWIND_AUTH_BASE_PATH });
    expect(options.secret).toBeUndefined();
    expect(api.getSession).toBeTypeOf('function');
  });

  it('refuses the key Better Auth falls back to', async () => {
    const { secret } = await betterAuth(config()).$context;
    const auth = defineAuth(config({ secret }));

    await expect(auth.api.getSession({ headers: new Headers() })).rejects.toThrow(NO_KEY);
  });

  it.each([
    ['one key', { secret: 'a-key-somebody-chose-for-this-app' }],
    [
      'a rotation',
      {
        secrets: [
          { version: 2, value: 'a-key-somebody-chose-for-this-app' },
          { version: 1, value: 'the-key-that-was-chosen-before-it' },
        ],
      },
    ],
  ])('answers once the project has %s', async (_what, options) => {
    const auth = defineAuth(config(options));

    await expect(auth.api.getSession({ headers: new Headers() })).resolves.toBeNull();
  });

  it.each(['development', 'test'])('answers with nothing configured in %s', async (mode) => {
    vi.stubEnv('NODE_ENV', mode);
    const auth = defineAuth(config());

    await expect(auth.api.getSession({ headers: new Headers() })).resolves.toBeNull();
  });
});
