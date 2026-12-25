import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { UPWIND_AUTH_SECRET_ENV } from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { prepareAuth } from '../src/auth/prepare.ts';
import { unsignedAuthWarning } from '../src/auth/unsigned.ts';

/** A signing key for a run on this machine, and the word about a deployment that has none. */

const PUBLIC_DEFAULT = 'better-auth-secret-12345678901234567890';

describe("a project's auth key", () => {
  let dir: string;
  let warned: string[];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'upwind-auth-secret-'));
    await mkdir(path.join(dir, 'app'));
    await writeFile(path.join(dir, 'auth.ts'), "export { defineAuth } from '@stayingupwind/auth';");
    warned = [];
    vi.spyOn(console, 'warn').mockImplementation((text: string) => {
      warned.push(text);
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it('is made once, and kept for the next run', async () => {
    const first = await prepareAuth(dir);
    const kept = await readFile(path.join(dir, '.upwind/auth/secret'), 'utf8');

    expect(first[UPWIND_AUTH_SECRET_ENV]).toBe(kept.trim());
    await expect(prepareAuth(dir)).resolves.toStrictEqual(first);
    expect(warned).toStrictEqual([]);
  });

  it.each([
    ['cannot be written', '.upwind'],
    ['is there and empty', '.upwind/auth/secret'],
  ])('is given to the run all the same when its file %s', async (_state, inTheWay) => {
    const file = path.join(dir, inTheWay);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, '');
    const environment = await prepareAuth(dir);

    expect(environment[UPWIND_AUTH_SECRET_ENV]?.length).toBeGreaterThanOrEqual(32);
    expect(warned).toStrictEqual([
      expect.stringContaining('upwind: could not keep a development auth secret'),
    ]);
  });

  it.each([
    ['no secret', {}],
    ['an empty one', { AUTH_SECRET: '' }],
    ['a blank one', { BETTER_AUTH_SECRET: ' ' }],
    ["Better Auth's public default", { AUTH_SECRET: PUBLIC_DEFAULT }],
    ['a rotation with a key missing', { BETTER_AUTH_SECRETS: '2:chosen,1:' }],
  ])('is warned of when a deployment would have %s', (_what, secrets) => {
    const warning = unsignedAuthWarning(dir, new Map(Object.entries(secrets)));

    expect(warning).toContain('the project signs users in');
    expect(warning).toContain('every page and route that reads a session');
  });

  it.each([
    ['AUTH_SECRET', 'chosen'],
    ['BETTER_AUTH_SECRET', 'chosen'],
    ['BETTER_AUTH_SECRETS', '2:chosen,1:before'],
  ])('is not warned of when a deployment has %s', (name, value) => {
    expect(unsignedAuthWarning(dir, new Map([[name, value]]))).toBeUndefined();
  });

  it('is not warned of in a project that has no auth config', async () => {
    await rm(path.join(dir, 'auth.ts'));

    expect(unsignedAuthWarning(dir, new Map())).toBeUndefined();
  });
});
