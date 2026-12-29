import { UPWIND_AUTH_BASE_PATH } from '@stayingupwind/core/paas';
import type { BetterAuthOptions } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { describe, expect, it } from 'vitest';

import { defineAuth } from '../src/index.ts';

/** How many sign-ins Better Auth takes from one visitor before it has them wait. */
const SIGN_INS = 3;
const HTTP_REFUSED = 401;
const HTTP_TOO_MANY = 429;

function config(options: BetterAuthOptions = {}): BetterAuthOptions {
  return {
    baseURL: 'http://localhost',
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    emailAndPassword: { enabled: true },
    // On by itself in production alone.
    rateLimit: { enabled: true },
    ...options,
  };
}

/** The answer to a wrong password sent with `headers`. */
async function guessed(
  auth: ReturnType<typeof defineAuth>,
  headers: Record<string, string>,
): Promise<number> {
  const answer = await auth.handler(
    new Request(`http://localhost${UPWIND_AUTH_BASE_PATH}/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost', ...headers },
      body: JSON.stringify({ email: 'nobody@example.com', password: 'not the password' }),
    }),
  );
  return answer.status;
}

describe('the visitor Better Auth counts requests for', () => {
  it('is the one the server names, and no other one waits for them', async () => {
    const auth = defineAuth(config());
    const first: number[] = [];
    for (let guess = 0; guess <= SIGN_INS; guess += 1) {
      // Another name each time, which a visitor may write and nothing here goes by.
      const claim = { 'cf-connecting-ip': `198.51.100.${String(guess)}` };
      first.push(await guessed(auth, { 'x-forwarded-for': '203.0.113.7', ...claim }));
    }

    expect(first).toStrictEqual([HTTP_REFUSED, HTTP_REFUSED, HTTP_REFUSED, HTTP_TOO_MANY]);
    await expect(guessed(auth, { 'x-forwarded-for': '203.0.113.8' })).resolves.toBe(HTTP_REFUSED);
  });

  it('is read from `x-forwarded-for`, where upwind writes them', () => {
    expect(defineAuth(config()).options.advanced?.ipAddress).toStrictEqual({
      ipAddressHeaders: ['x-forwarded-for'],
    });
  });

  it('is read as the project says, where it says so', () => {
    const { options } = defineAuth(
      config({
        advanced: {
          cookiePrefix: 'shop',
          ipAddress: { ipAddressHeaders: ['x-client-ip'], ipv6Subnet: 56 },
        },
      }),
    );

    expect(options.advanced).toMatchObject({
      cookiePrefix: 'shop',
      ipAddress: { ipAddressHeaders: ['x-client-ip'], ipv6Subnet: 56 },
    });
  });
});
