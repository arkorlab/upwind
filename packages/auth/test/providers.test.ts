import { type Auth, type BetterAuthOptions } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { username } from 'better-auth/plugins';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';

import { defineAuth } from '../src/index.ts';

/** The credentials of a provider, for a project that declares it as `{ github: {} }` and no more. */

const KEY = 'a key of the project’s own, for this test';
const NONE = { user: [], session: [], account: [], verification: [] };
const CALLBACK = 'http://localhost/__upwind/auth/callback';

/** What a config needs beside its providers, whatever the test. */
function rest(): Pick<BetterAuthOptions, 'baseURL' | 'database' | 'logger'> {
  return { baseURL: 'http://localhost', database: memoryAdapter(NONE), logger: { disabled: true } };
}

describe('a provider declared without credentials', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('AUTH_SECRET', KEY);
    vi.stubEnv('GITHUB_CLIENT_ID', 'from the environment');
    vi.stubEnv('GITHUB_CLIENT_SECRET', 'its secret');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('has those the environment has for it', async () => {
    const auth = defineAuth({ ...rest(), socialProviders: { github: { scope: ['repo'] } } });
    const { url = '' } = await auth.api.signInSocial({ body: { provider: 'github' } });
    const asked = new URL(url);

    expect(asked.origin).toBe('https://github.com');
    expect(Object.fromEntries(asked.searchParams)).toMatchObject({
      client_id: 'from the environment',
      redirect_uri: `${CALLBACK}/github`,
      scope: 'read:user user:email repo',
    });
    expect(auth.options.socialProviders).toStrictEqual({
      github: { clientId: 'from the environment', clientSecret: 'its secret', scope: ['repo'] },
    });
  });

  it('has them under the option its provider reads', () => {
    vi.stubEnv('TIKTOK_CLIENT_KEY', 'a key');
    vi.stubEnv('TIKTOK_CLIENT_SECRET', 'a secret');
    const auth = defineAuth({ ...rest(), socialProviders: { tiktok: {} } });

    expect(auth.options.socialProviders).toStrictEqual({
      tiktok: { clientKey: 'a key', clientSecret: 'a secret' },
    });
  });

  it.each<[string, NonNullable<BetterAuthOptions['socialProviders']>]>([
    ['names both', { github: { clientId: 'its own', clientSecret: 'its own' } }],
    ['names one of them', { github: { clientId: 'its own' } }],
    ['names them by variables that are not set', { github: { clientId: '', clientSecret: '' } }],
    ['is a function that finds them out', { github: () => ({ clientId: 'its own' }) }],
  ])('is given none when the declaration %s', (_how, socialProviders) => {
    const auth = defineAuth({ ...rest(), socialProviders });

    expect(auth.options.socialProviders).toStrictEqual(socialProviders);
  });

  it('is left without any where there are none', () => {
    const auth = defineAuth({ ...rest(), socialProviders: { discord: {} } });

    expect(auth.options.socialProviders).toStrictEqual({ discord: {} });
  });

  it('has the instance typed as its config declares it', () => {
    const auth = defineAuth({
      ...rest(),
      plugins: [username()],
      // A callback, whose parameter is typed before the options as a whole are.
      socialProviders: { github: { mapProfileToUser: (profile) => ({ name: profile.login }) } },
      user: { additionalFields: { team: { type: 'string', required: true } } },
    });

    expectTypeOf(auth.api.signInUsername).toBeFunction();
    expectTypeOf<(typeof auth.$Infer.Session)['user']['team']>().toBeString();

    expect(auth.api.signInUsername).toBeTypeOf('function');
  });

  it('changes nothing about how other options are typed', () => {
    const options = { socialProviders: { github: { clientId: 'its own' } } };

    expectTypeOf(defineAuth<typeof options>).returns.toEqualTypeOf<Auth<typeof options>>();
    expectTypeOf(defineAuth).returns.toEqualTypeOf<Auth>();

    expect(defineAuth({ ...rest(), ...options }).options.socialProviders).toStrictEqual(
      options.socialProviders,
    );
  });

  it('is not one whose credentials may be missing', () => {
    const clientId = process.env['GITHUB_ID'];
    // @ts-expect-error -- Nothing would say that the variable is not set.
    const auth = defineAuth({ ...rest(), socialProviders: { github: { clientId } } });

    expect(clientId).toBeUndefined();
    expect(auth.options.basePath).toBe('/__upwind/auth');
  });
});
