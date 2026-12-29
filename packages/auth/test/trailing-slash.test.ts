import { UPWIND_AUTH_BASE_PATH, UPWIND_AUTH_LOCAL_DEV_ENV } from '@stayingupwind/core/paas';
import type { BetterAuthOptions } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEV_PROVIDER_ID } from '../src/dev-provider.ts';
import { defineAuth } from '../src/index.ts';

const ORIGIN = 'http://localhost';

function config(options: BetterAuthOptions = {}): BetterAuthOptions {
  return {
    baseURL: ORIGIN,
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    ...options,
  };
}

/** What `auth` answers at a path under its own, spelled as `next.config`'s `trailingSlash` has it. */
async function asked(auth: ReturnType<typeof defineAuth>, path: string): Promise<Response> {
  return auth.handler(new Request(`${ORIGIN}${UPWIND_AUTH_BASE_PATH}${path}`));
}

describe('a path that ends in a slash, as every one of a project with `trailingSlash` does', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is answered as the path without it', async () => {
    const auth = defineAuth(config());
    const answers = [await asked(auth, '/get-session'), await asked(auth, '/get-session/')];

    expect(answers.map((answer) => answer.status)).toStrictEqual([200, 200]);
    await expect(answers[1]?.json()).resolves.toBeNull();
  });

  it('is refused where the project has Better Auth tell the two apart', async () => {
    const auth = defineAuth(config({ advanced: { skipTrailingSlashes: false } }));
    const answer = await asked(auth, '/get-session/');

    expect(answer.status).toBe(404);
  });

  it('leads on to the callback of a sign-in with the stand-in', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv(UPWIND_AUTH_LOCAL_DEV_ENV, '1');
    vi.stubEnv('AUTH_SECRET', undefined);
    vi.stubEnv('BETTER_AUTH_SECRET', undefined);
    // The path is in the URL here, and `basePath` names another one: only the request has it right.
    const auth = defineAuth(config({ baseURL: `${ORIGIN}/shop/auth`, logger: { disabled: true } }));
    const query = new URLSearchParams({
      provider: DEV_PROVIDER_ID,
      state: 'one',
      email: 'dev@localhost',
    });
    const answer = await auth.handler(
      new Request(`${ORIGIN}/shop/auth/fake/authorize/?${query.toString()}`, {
        headers: { host: 'localhost' },
      }),
    );
    const next = new URL(answer.headers.get('location') ?? '', ORIGIN);

    expect(answer.status).toBe(302);
    expect(next.pathname).toBe(`/shop/auth/callback/${DEV_PROVIDER_ID}`);
    expect(next.searchParams.get('state')).toBe('one');
  });
});
