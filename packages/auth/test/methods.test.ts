import { UPWIND_AUTH_BASE_PATH } from '@stayingupwind/core/paas';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createAuthEndpoint } from 'better-auth/api';
import { describe, expect, it } from 'vitest';

import { defineAuth } from '../src/index.ts';
import { toNextHandler } from '../src/next.ts';

/** The methods a route serves auth under, which a plugin's endpoints may need all of. */

const ORIGIN = 'http://localhost';
const METHODS = ['DELETE', 'PATCH', 'PUT'] as const;

/** A plugin whose endpoint answers which method it was asked with. */
const directory = {
  id: 'directory',
  endpoints: {
    changeMember: createAuthEndpoint('/member', { method: [...METHODS] }, async (ctx) =>
      ctx.json({ method: ctx.method }),
    ),
  },
};

const auth = defineAuth({
  // Which Better Auth leaves out of a test run unless it is told.
  advanced: { disableOriginCheck: false },
  baseURL: ORIGIN,
  database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
  logger: { disabled: true },
  plugins: [directory],
});

function change(method: string, origin: string): Request {
  return new Request(`${ORIGIN}${UPWIND_AUTH_BASE_PATH}/member`, {
    method,
    headers: { cookie: 'any=cookie', origin },
  });
}

describe.each(METHODS)('a %s to the route upwind writes', (method) => {
  it('reaches the endpoint of a plugin', async () => {
    const answer = await toNextHandler({ auth })[method](change(method, ORIGIN));

    await expect(answer.json()).resolves.toStrictEqual({ method });
  });

  it('is refused from the page of another origin', async () => {
    const answer = await toNextHandler({ auth })[method](change(method, 'https://other.example'));

    expect(answer.status).toBe(403);
  });
});
