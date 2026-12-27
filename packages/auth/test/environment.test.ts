import { UPWIND_AUTH_LOCAL_DEV_ENV, UPWIND_AUTH_SECRET_ENV } from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { envValue, isLocalDevelopment, isProduction } from '../src/environment.ts';

describe('the auth environment', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', undefined);
    vi.stubEnv(UPWIND_AUTH_LOCAL_DEV_ENV, undefined);
    vi.stubEnv(UPWIND_AUTH_SECRET_ENV, undefined);
    vi.stubEnv('BETTER_AUTH_SECRET', undefined);
    vi.stubEnv('AUTH_SECRET', undefined);
    vi.stubEnv('BETTER_AUTH_SECRETS', undefined);
  });

  afterEach(() => vi.unstubAllEnvs());

  describe('envValue', () => {
    it.each([
      ['unset', undefined, undefined],
      ['empty', '', undefined],
      ['set', 'example-value', 'example-value'],
    ])('reads a variable that is %s', (_state, value, expected) => {
      vi.stubEnv(UPWIND_AUTH_SECRET_ENV, value);

      expect(envValue(UPWIND_AUTH_SECRET_ENV)).toBe(expected);
    });
  });

  describe('isProduction', () => {
    it.each([
      ['production', true],
      ['development', false],
      ['test', false],
      [undefined, false],
      ['', false],
      ['PRODUCTION', false],
    ])('with NODE_ENV=%j returns %s', (environment, expected) => {
      vi.stubEnv('NODE_ENV', environment);

      expect(isProduction()).toBe(expected);
    });
  });

  describe('isLocalDevelopment', () => {
    it.each([
      ['development', '1', true],
      ['development', undefined, false],
      [undefined, '1', false],
      ['production', '1', false],
      ['test', '1', false],
      ['development', '0', false],
      ['development', 'true', false],
    ])(
      'with NODE_ENV=%j and an attestation of %j returns %s',
      (environment, attestation, expected) => {
        vi.stubEnv('NODE_ENV', environment);
        vi.stubEnv(UPWIND_AUTH_LOCAL_DEV_ENV, attestation);

        expect(isLocalDevelopment()).toBe(expected);
      },
    );
  });
});
