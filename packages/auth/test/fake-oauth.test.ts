import {
  UPWIND_AUTH_BASE_PATH,
  UPWIND_AUTH_LOCAL_DEV_ENV,
  UPWIND_AUTH_LOCAL_HOST_ENV,
  UPWIND_AUTH_SECRET_ENV,
} from '@stayingupwind/core/paas';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { defineAuth } from '../src/index.ts';

/**
 * Whom the stand-in provider issues an identity to: a request for a name that is this machine's own,
 * and no other that reaches the listener, whoever is at its other end.
 */

const ORIGIN = 'http://localhost:3000';
const TUNNEL = 'app.tunnel.example';

/** A project that declared a provider and configured nothing, as `upwind dev` would run it. */
function project() {
  const warnings: string[] = [];
  const auth = defineAuth({
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    logger: {
      level: 'warn',
      // Better Auth has something of its own to say of a project with no base URL.
      log: (_level, message) => {
        if (message.startsWith('upwind:')) warnings.push(message);
      },
    },
    socialProviders: { github: { clientId: '', clientSecret: '' } },
  });
  return { auth, warnings };
}

type Project = ReturnType<typeof project>['auth'];

/** The authorization page's own URL, for a flow Better Auth has started. */
async function authorization(auth: Project): Promise<{ url: URL; cookie: string }> {
  const response = await auth.handler(
    new Request(`${ORIGIN}${UPWIND_AUTH_BASE_PATH}/sign-in/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', host: 'localhost:3000', origin: ORIGIN },
      body: JSON.stringify({ provider: 'github', callbackURL: '/' }),
    }),
  );
  const { url } = (await response.json()) as { url: string };
  return {
    url: new URL(url),
    cookie: response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(';', 1)[0])
      .join('; '),
  };
}

/** The stand-in asked, under the names a request claims, to sign somebody in. */
async function askedFor(auth: Project, headers: Record<string, string>): Promise<Response> {
  const { url } = await authorization(auth);
  url.searchParams.set('email', 'admin@example.com');
  return auth.handler(new Request(url, { headers }));
}

describe('the stand-in provider', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv(UPWIND_AUTH_LOCAL_DEV_ENV, '1');
    vi.stubEnv(UPWIND_AUTH_LOCAL_HOST_ENV, undefined);
    vi.stubEnv(UPWIND_AUTH_SECRET_ENV, 'generated-key-of-this-machine-alone');
    for (const name of ['BETTER_AUTH_SECRET', 'AUTH_SECRET', 'BETTER_AUTH_SECRETS']) {
      vi.stubEnv(name, undefined);
    }
  });

  afterEach(() => vi.unstubAllEnvs());

  it('signs in whoever the page was told to, on this machine', async () => {
    const { auth, warnings } = project();
    const { url, cookie } = await authorization(auth);
    const page = await auth.handler(new Request(url, { headers: { host: url.host, cookie } }));

    expect(url.pathname).toBe(`${UPWIND_AUTH_BASE_PATH}/fake/authorize`);
    await expect(page.text()).resolves.toContain('upwind is standing in for GitHub');

    url.searchParams.set('email', 'jane.doe@example.com');
    const issued = await auth.handler(new Request(url, { headers: { host: url.host, cookie } }));
    const location = issued.headers.get('location') ?? '';

    expect(issued.status).toBe(302);

    const callback = await auth.handler(
      new Request(location, { headers: { host: url.host, cookie } }),
    );
    const session = callback.headers
      .getSetCookie()
      .find((each) => each.includes('session_token'))
      ?.split(';', 1)[0];
    const signedIn = await auth.api.getSession({ headers: new Headers({ cookie: session ?? '' }) });

    expect(signedIn?.user).toMatchObject({
      email: 'jane.doe@example.com',
      name: 'jane doe',
      emailVerified: true,
    });
    expect(warnings).toStrictEqual([]);
  });

  it.each([
    ['a name whose DNS was pointed here', { host: 'evil.test:3000' }],
    ['a tunnel that keeps the name it was reached by', { host: TUNNEL }],
    ['a tunnel that hands it on', { host: 'localhost:3000', 'x-forwarded-host': TUNNEL }],
    [
      'a proxy that adds to what a visitor claimed',
      { host: 'localhost:3000', 'x-forwarded-host': `localhost:3000, ${TUNNEL}` },
    ],
    ['an address of another machine', { host: '203.0.113.9:3000' }],
    ['no name at all', {}],
  ])('issues no identity under %s, and says so in the terminal', async (_name, headers) => {
    const { auth, warnings } = project();
    const response = await askedFor(auth, headers);

    expect(response.status).toBe(404);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('cache-control')).toBe('no-store');
    await expect(response.text()).resolves.toBe('');
    expect(warnings).toStrictEqual([
      expect.stringContaining('upwind: the stand-in sign-in page answers only under localhost'),
    ]);
  });

  it('answers under the name upwind dev was asked to listen under, and that one alone', async () => {
    vi.stubEnv(UPWIND_AUTH_LOCAL_HOST_ENV, 'Dev.Example');
    const { auth } = project();
    const own = await askedFor(auth, { host: 'dev.example:3000' });
    const other = await askedFor(auth, { host: 'evil.dev.example:3000' });

    expect(own.status).toBe(302);
    expect(other.status).toBe(404);
  });
});
