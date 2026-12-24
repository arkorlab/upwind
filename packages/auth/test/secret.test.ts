import {
  UPWIND_AUTH_BASE_PATH,
  UPWIND_AUTH_LOCAL_DEV_ENV,
  UPWIND_AUTH_SECRET_ENV,
} from '@stayingupwind/core/paas';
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
      ['an empty rotation list', { secrets: [] }],
    ])('counts %s in config as explicitly configured', (_source, options) => {
      expect(hasConfiguredSecret(options)).toBe(true);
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
    it.each([undefined, 'generated-key'])(
      'asks for a configured key in production when the generated key is %j',
      (generated) => {
        vi.stubEnv('NODE_ENV', 'production');
        vi.stubEnv(UPWIND_AUTH_SECRET_ENV, generated);
        const message = missingProductionSecret({});

        expect(message).toContain(UPWIND_AUTH_BASE_PATH);
        expect(message).toContain('Set AUTH_SECRET');
      },
    );

    it('returns no error when production uses rotating environment keys', () => {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv('BETTER_AUTH_SECRETS', '2:current-key,1:previous-key');

      expect(missingProductionSecret({})).toBeUndefined();
    });

    it('returns no error when production uses a key from config', () => {
      vi.stubEnv('NODE_ENV', 'production');

      expect(missingProductionSecret({ secret: 'configured-key' })).toBeUndefined();
    });

    it('returns no error for an unconfigured development run', () => {
      vi.stubEnv('NODE_ENV', 'development');

      expect(missingProductionSecret({})).toBeUndefined();
    });
  });
});
