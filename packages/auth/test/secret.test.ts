import { UPWIND_AUTH_LOCAL_DEV_ENV, UPWIND_AUTH_SECRET_ENV } from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hasConfiguredSecret, missingProductionSecret, resolveSecret } from '../src/secret.ts';

const configuredOptions = [
  ['a single key', { secret: 'configured-key' }],
  [
    'a rotation list',
    {
      secrets: [
        { version: 2, value: 'current-key' },
        { version: 1, value: 'previous-key' },
      ],
    },
  ],
] as const;

/** What Better Auth signs with when it is given nothing: the same in every copy of it. */
const PUBLIC_DEFAULT = 'better-auth-secret-12345678901234567890';

const configuredEnv = [
  ['BETTER_AUTH_SECRET', 'configured-key'],
  ['AUTH_SECRET', 'configured-key'],
  ['BETTER_AUTH_SECRETS', '2:current-key,1:previous-key'],
] as const;

describe('auth signing keys', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', undefined);
    vi.stubEnv(UPWIND_AUTH_LOCAL_DEV_ENV, undefined);
    vi.stubEnv(UPWIND_AUTH_SECRET_ENV, undefined);
    for (const [name] of configuredEnv) {
      vi.stubEnv(name, undefined);
    }
  });

  afterEach(() => vi.unstubAllEnvs());

  describe('hasConfiguredSecret', () => {
    it('finds no configured key when neither config nor the environment supplies one', () => {
      expect(hasConfiguredSecret({})).toBe(false);
    });

    it.each(configuredOptions)('recognizes %s in config', (_source, options) => {
      expect(hasConfiguredSecret(options)).toBe(true);
    });

    it.each([
      ['an empty secret', { secret: '' }],
      ['a blank secret', { secret: ' ' }],
      ['an empty rotation list', { secrets: [] }],
      ["Better Auth's public default", { secret: PUBLIC_DEFAULT }],
    ])('counts %s in config as no key', (_source, options) => {
      expect(hasConfiguredSecret(options)).toBe(false);
    });

    it.each(configuredEnv)('recognizes %s on its own', (name, value) => {
      vi.stubEnv(name, value);

      expect(hasConfiguredSecret({})).toBe(true);
    });

    it.each(configuredEnv.map(([name]) => name))('treats an empty %s as unset', (name) => {
      vi.stubEnv(name, '');

      expect(hasConfiguredSecret({})).toBe(false);
    });
  });

  describe('resolveSecret', () => {
    it.each(['development', 'test', undefined])(
      'uses the generated key with NODE_ENV=%j',
      (environment) => {
        vi.stubEnv('NODE_ENV', environment);
        vi.stubEnv(UPWIND_AUTH_SECRET_ENV, 'generated-key');

        expect(resolveSecret({})).toBe('generated-key');
      },
    );

    it.each([
      ['an empty secret', { secret: '' }],
      ['an empty rotation list', { secrets: [] }],
    ])('uses the generated key over %s in config', (_source, options) => {
      vi.stubEnv('NODE_ENV', 'development');
      vi.stubEnv(UPWIND_AUTH_SECRET_ENV, 'generated-key');

      expect(resolveSecret(options)).toBe('generated-key');
    });

    it('gives a test run one key of its own when nothing names any', () => {
      vi.stubEnv('NODE_ENV', 'test');
      const key = resolveSecret({});

      expect(key?.length).toBeGreaterThanOrEqual(32);
      expect(key).not.toBe(PUBLIC_DEFAULT);
      expect(resolveSecret({})).toBe(key);
    });

    it.each([undefined, ''])('returns undefined if the generated key is %j', (value) => {
      vi.stubEnv('NODE_ENV', 'development');
      vi.stubEnv(UPWIND_AUTH_SECRET_ENV, value);

      expect(resolveSecret({})).toBeUndefined();
    });

    it.each(configuredOptions)('leaves %s in config to Better Auth', (_source, options) => {
      vi.stubEnv('NODE_ENV', 'development');
      vi.stubEnv(UPWIND_AUTH_SECRET_ENV, 'generated-key');

      expect(resolveSecret(options)).toBeUndefined();
    });

    it.each(configuredEnv)('leaves %s in the environment to Better Auth', (name, value) => {
      vi.stubEnv('NODE_ENV', 'development');
      vi.stubEnv(UPWIND_AUTH_SECRET_ENV, 'generated-key');
      vi.stubEnv(name, value);

      expect(resolveSecret({})).toBeUndefined();
    });

    it('returns no generated key in production', () => {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv(UPWIND_AUTH_SECRET_ENV, 'generated-key');

      expect(resolveSecret({})).toBeUndefined();
    });
  });

  describe('missingProductionSecret', () => {
    it.each(['production', 'staging', undefined])('asks for a key with NODE_ENV=%j', (mode) => {
      vi.stubEnv('NODE_ENV', mode);

      expect(missingProductionSecret({})).toContain('Set AUTH_SECRET');
    });

    it('does not take the generated key for one in production', () => {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv(UPWIND_AUTH_SECRET_ENV, 'generated-key');

      expect(missingProductionSecret({ secret: resolveSecret({}) })).toContain('Set AUTH_SECRET');
    });

    it.each([
      ['an empty secret', { secret: '' }],
      ['a blank secret', { secret: ' ' }],
      ["Better Auth's public default", { secret: PUBLIC_DEFAULT }],
      ['an empty rotation list', { secrets: [] }],
      ['a rotation with a blank key', { secrets: [{ value: 'current-key' }, { value: '' }] }],
      [
        'a rotation with the public default',
        { secrets: [{ value: 'current-key' }, { value: PUBLIC_DEFAULT }] },
      ],
    ])('asks for a key in production given %s in config', (_source, options) => {
      vi.stubEnv('NODE_ENV', 'production');

      expect(missingProductionSecret(options)).toContain('Set AUTH_SECRET');
    });

    it.each([
      ['BETTER_AUTH_SECRET', ''],
      ['BETTER_AUTH_SECRET', PUBLIC_DEFAULT],
      ['AUTH_SECRET', ' '],
      ['AUTH_SECRET', PUBLIC_DEFAULT],
      ['BETTER_AUTH_SECRETS', '2:current-key,1:'],
      ['BETTER_AUTH_SECRETS', `1:${PUBLIC_DEFAULT}`],
    ])('asks for a key in production given %s=%j', (name, value) => {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv(name, value);

      expect(missingProductionSecret({})).toContain('Set AUTH_SECRET');
    });

    it.each(configuredEnv)('returns no error when production has %s', (name, value) => {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv(name, value);

      expect(missingProductionSecret({})).toBeUndefined();
    });

    it.each(configuredOptions)('returns no error when production has %s', (_source, options) => {
      vi.stubEnv('NODE_ENV', 'production');

      expect(missingProductionSecret(options)).toBeUndefined();
    });

    it('returns no error for an unconfigured development run', () => {
      vi.stubEnv('NODE_ENV', 'development');

      expect(missingProductionSecret({})).toBeUndefined();
    });
  });
});
