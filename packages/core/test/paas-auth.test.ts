import { describe, expect, it } from 'vitest';

import { areAuthKeys, AUTH_SECRET_ENVS, authKeys, isAuthKey } from '../src/paas/auth.ts';

/**
 * Which keys an application would sign its sessions with, read once for the package that refuses to
 * run without one and for the CLI that warns of a deployment without one.
 */

const PUBLIC_DEFAULT = 'better-auth-secret-12345678901234567890';

function environment(given: Record<string, string>): (name: string) => string | undefined {
  return (name) => given[name];
}

describe('the keys an auth config would sign with', () => {
  it('finds none where nothing is set', () => {
    expect(authKeys(environment({}))).toStrictEqual([]);
    expect(areAuthKeys([])).toBe(false);
  });

  it.each(AUTH_SECRET_ENVS)('finds the one in %s', (name) => {
    expect(authKeys(environment({ [name]: 'key' }))).toStrictEqual(['key']);
  });

  it.each([
    [{ secret: 'config' }, ['config']],
    [{ secret: '' }, ['better']],
    [{}, ['better']],
  ])('takes the first single key that is not empty: %j', (options, expected) => {
    const read = environment({ BETTER_AUTH_SECRET: 'better', AUTH_SECRET: 'auth' });

    expect(authKeys(read, options)).toStrictEqual(expected);
  });

  it('puts a rotation in the config before one in the environment', () => {
    const read = environment({ BETTER_AUTH_SECRETS: '4:env-new, 3:env-old' });
    const secrets = [
      { version: 2, value: 'new' },
      { version: 1, value: 'old' },
    ];

    expect(authKeys(read, { secrets })).toStrictEqual(['new', 'old']);
    expect(authKeys(read)).toStrictEqual(['env-new', 'env-old']);
  });

  it('counts the single key beside a rotation, which still opens what was sealed before it', () => {
    const read = environment({ BETTER_AUTH_SECRETS: '2:new', AUTH_SECRET: 'before' });

    expect(authKeys(read)).toStrictEqual(['new', 'before']);
    // Better Auth leaves the public default out of a rotation itself.
    expect(
      authKeys(environment({ BETTER_AUTH_SECRETS: '2:new', AUTH_SECRET: PUBLIC_DEFAULT })),
    ).toStrictEqual(['new']);
  });

  it.each([
    ['a value somebody chose', 'chosen', true],
    ['an empty one', '', false],
    ['a blank one', ' \n', false],
    ['the public default', PUBLIC_DEFAULT, false],
    ['no value', undefined, false],
    ['something that is no string', 7, false],
  ])('judges %s', (_what, key, expected) => {
    expect(isAuthKey(key)).toBe(expected);
  });

  it.each([
    ['a blank entry', [{ value: 'new' }, { value: ' ' }]],
    ['the public default', [{ value: 'new' }, { value: PUBLIC_DEFAULT }]],
    ['an entry with no value', [{ value: 'new' }, null]],
    ['no entry', []],
  ])('does not sign with a rotation that has %s', (_what, secrets) => {
    const keys = authKeys(environment({}), { secrets });

    expect(areAuthKeys(keys)).toBe(false);
  });
});
