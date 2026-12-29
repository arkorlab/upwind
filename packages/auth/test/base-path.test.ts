import { UPWIND_AUTH_BASE_PATH } from '@stayingupwind/core/paas';
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { toNextJsHandler } from 'better-auth/next-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAuthClient } from '../src/client.ts';
import { defineAuth } from '../src/index.ts';
import { toNextHandler } from '../src/next.ts';

/**
 * Auth in a project whose `next.config` has a `basePath`: served and named below it, though Next.js
 * hands a route a URL without it.
 */

const ORIGIN = 'http://localhost';
const PREFIX = '/docs';
const KEY = 'a key of the project’s own, for this test';
const NEW_USER = { email: 'one@example.com', name: 'One', password: 'a long password' };

function config(options: BetterAuthOptions = {}): BetterAuthOptions {
  return {
    baseURL: ORIGIN,
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    emailAndPassword: { enabled: true },
    logger: { disabled: true },
    socialProviders: { github: { clientId: 'an id', clientSecret: 'a secret' } },
    ...options,
  };
}

function posted(path: string, body: unknown): Request {
  return new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN },
    body: JSON.stringify(body),
  });
}

/** Where a sign-in with GitHub, asked for at `path`, has GitHub send the browser back to. */
async function callbackOf(
  answer: (request: Request) => Promise<Response>,
  path: string,
): Promise<string | null> {
  const asked = await answer(posted(`${path}/sign-in/social`, { provider: 'github' }));
  const { url } = (await asked.json()) as { url: string };
  return new URL(url).searchParams.get('redirect_uri');
}

describe('auth below the `basePath` of `next.config`', () => {
  beforeEach(() => {
    vi.stubEnv('__NEXT_ROUTER_BASEPATH', PREFIX);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('answers the route upwind writes, and names itself as a browser asks for it', async () => {
    const auth = defineAuth(config());
    const { GET: ask, POST: post } = toNextHandler({ auth });
    const signedUp = await post(posted(`${UPWIND_AUTH_BASE_PATH}/sign-up/email`, NEW_USER));
    const cookie = signedUp.headers.getSetCookie().map((line) => line.split(';', 1)[0]);
    const session = await ask(
      new Request(`${ORIGIN}${UPWIND_AUTH_BASE_PATH}/get-session?disableCookieCache=true`, {
        headers: { cookie: cookie.join('; ') },
      }),
    );

    expect(auth.options.basePath).toBe('/docs/__upwind/auth');
    await expect(session.json()).resolves.toMatchObject({ user: { email: NEW_USER.email } });
    await expect(callbackOf(post, UPWIND_AUTH_BASE_PATH)).resolves.toBe(
      `${ORIGIN}/docs/__upwind/auth/callback/github`,
    );
  });

  it('answers a route of the project’s own, at the whole path it configured', async () => {
    const basePath = '/docs/api/auth';
    const auth = defineAuth(config({ basePath }));
    const { POST: post } = toNextJsHandler(auth);
    const { POST: checked } = toNextHandler({ auth }, { basePath });
    const callbacks = [post, checked].map(async (answer) => callbackOf(answer, '/api/auth'));

    await expect(Promise.all(callbacks)).resolves.toStrictEqual(
      callbacks.map(() => `${ORIGIN}/docs/api/auth/callback/github`),
    );
  });

  it.each([
    // As a server that takes nothing off hands it on.
    ['a request that has the base path', '/docs/api/auth', '/docs/api/auth'],
    // A folder in `app` that has the name of the base path.
    ['a route whose own path begins as the base path does', '/docs/docs/auth', '/docs/auth'],
    ['a project that configured the path its route sees', '/api/auth', '/api/auth'],
    ['a project that has it at the root of its routes', '/', ''],
  ])('answers %s', async (_what, basePath, asked) => {
    const auth = defineAuth(config({ basePath }));
    const answer = await auth.fetch(new Request(`${ORIGIN}${asked}/get-session`));

    expect(answer.status).toBe(200);
  });

  it('serves a Better Auth instance of the project’s own making, at either spelling', async () => {
    const answers = [UPWIND_AUTH_BASE_PATH, '/docs/__upwind/auth', '/api/auth'].map(
      async (basePath) => {
        const { GET: ask } = toNextHandler({ auth: betterAuth(config({ basePath, secret: KEY })) });
        const answer = await ask(new Request(`${ORIGIN}${UPWIND_AUTH_BASE_PATH}/get-session`));
        return answer.status;
      },
    );

    await expect(Promise.all(answers)).resolves.toStrictEqual([200, 200, 404]);
  });

  it('is where the client asks, unless the project says otherwise', async () => {
    const customFetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(null))
      .mockResolvedValueOnce(Response.json(null));
    const options = { baseURL: ORIGIN, fetchOptions: { customFetchImpl } };
    await createAuthClient(options).getSession();
    await createAuthClient({ ...options, basePath: '/docs/api/auth' }).getSession();

    expect(customFetchImpl.mock.calls.map(([asked]) => new Request(asked).url)).toStrictEqual([
      `${ORIGIN}/docs/__upwind/auth/get-session`,
      `${ORIGIN}/docs/api/auth/get-session`,
    ]);
  });
});

describe('auth in a project without a `basePath`', () => {
  it('is handed requests as they come, by the instance Better Auth made', async () => {
    const request = new Request(`${ORIGIN}${UPWIND_AUTH_BASE_PATH}/get-session`);
    const auth = defineAuth(config());
    const answer = await auth.handler(request);

    expect(auth.options.basePath).toBe(UPWIND_AUTH_BASE_PATH);
    expect(auth.handler).toBe(auth.fetch);
    expect(answer.status).toBe(200);
  });
});
