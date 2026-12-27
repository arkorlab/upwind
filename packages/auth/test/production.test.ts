import { UPWIND_AUTH_SECRET_ENV } from '@stayingupwind/core/paas';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { defineAuth } from '../src/index.ts';

/**
 * What a production run is given that nobody had to ask for. Better Auth reads what kind of run it is
 * in once, as it is evaluated, and from the environment itself — where a Function has put `NODE_ENV`
 * by then, and where this puts it before anything above is imported.
 */
vi.hoisted(() => {
  vi.stubEnv('NODE_ENV', 'production');
  // The test runner's own, which Better Auth reads as a run that needs no key.
  vi.stubEnv('TEST', undefined);
});

const NO_ROWS = { user: [], session: [], account: [], verification: [] };

/** A project with a database, served where upwind serves it or where it says itself. */
function project(basePath: string | undefined) {
  return defineAuth({
    database: memoryAdapter({ ...NO_ROWS }),
    ...(basePath !== undefined && { basePath }),
  });
}

describe('a production run', () => {
  beforeEach(() => {
    vi.stubEnv('BETTER_AUTH_SECRET', undefined);
    vi.stubEnv('BETTER_AUTH_SECRETS', undefined);
    vi.stubEnv('AUTH_SECRET', 'q8Zr0Jx5vN2mWb7TfYc4LkSd9HgEu1Pa');
  });

  afterAll(() => vi.unstubAllEnvs());

  describe.each([
    ['where upwind serves it', undefined],
    ['at a path of the project’s own', '/api/auth'],
  ])('%s', (_name, basePath) => {
    it('limits how often one client may ask', async () => {
      const context = await project(basePath).$context;

      expect(context.rateLimit).toMatchObject({ enabled: true, storage: 'memory' });
    });

    it('keeps its session cookie to https', async () => {
      const { sessionToken } = (await project(basePath).$context).authCookies;

      expect(sessionToken.name).toBe('__Secure-better-auth.session_token');
      expect(sessionToken.attributes).toMatchObject({ secure: true, httpOnly: true });
    });

    it('signs with no key but one the deployment was given', async () => {
      vi.stubEnv('AUTH_SECRET', undefined);
      vi.stubEnv(UPWIND_AUTH_SECRET_ENV, 'the-key-this-machine-generated-for-itself');
      const { $context: context } = project(basePath);

      await expect(context).rejects.toThrow('this run has no key to sign sessions with');
    });
  });
});
