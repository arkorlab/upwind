import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  credentialsProblem,
  takeCredentials,
  takeEnvironmentCredentials,
} from '../../src/deploy/credentials.ts';
import { readSecret, readSecrets, reservedNames } from '../../src/deploy/env.ts';

function file(text: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'upwind-deploy-env-'));
  const at = path.join(dir, '.env');
  writeFileSync(at, text);
  return at;
}

const NONE = reservedNames([]);

describe("a deployment's secrets", () => {
  it('are every variable of each file, a later file winning, and the named ones from the environment over both', async () => {
    const first = file('A=1\nB=2\n');
    const second = file('B=3\nC=4\n');
    const secrets = await readSecrets({
      files: [first, second],
      names: ['C', 'D'],
      env: { C: 'env', D: 'only-env' },
      reserved: NONE,
    });

    expect(Object.fromEntries(secrets)).toStrictEqual({ A: '1', B: '3', C: 'env', D: 'only-env' });
  });

  it('refuse a name that neither the environment nor a file sets', async () => {
    await expect(
      readSecrets({ files: [], names: ['MISSING'], env: {}, reserved: NONE }),
    ).rejects.toThrow(/names MISSING, which neither the environment nor an --env-file sets/u);
  });

  it('refuse a credential, a name the host binds, and a storage binding', async () => {
    await expect(
      readSecrets({
        files: [file('CLOUDFLARE_API_TOKEN=x\n')],
        names: [],
        env: {},
        reserved: NONE,
      }),
    ).rejects.toThrow(/Cloudflare credential/u);
    await expect(
      readSecrets({ files: [file('ARKOR_CACHE_TOKEN=x\n')], names: [], env: {}, reserved: NONE }),
    ).rejects.toThrow(/binds for itself/u);
    await expect(
      readSecrets({
        files: [file('DB=x\n')],
        names: [],
        env: {},
        reserved: reservedNames([{ name: 'DB' }]),
      }),
    ).rejects.toThrow(/binds for itself/u);
  });

  it('keeps workflow namespace names until the build shows whether they are needed', async () => {
    const secrets = await readSecrets({
      files: [file('UPWIND_WORKFLOW_RUN=scheduled\n')],
      names: ['UPWIND_WORKFLOW_PROJECT'],
      env: { UPWIND_WORKFLOW_PROJECT: 'shop' },
      reserved: NONE,
    });

    expect(Object.fromEntries(secrets)).toStrictEqual({
      UPWIND_WORKFLOW_RUN: 'scheduled',
      UPWIND_WORKFLOW_PROJECT: 'shop',
    });
  });

  it('refuse a value over what a Worker holds, and a declaration of __proto__', async () => {
    await expect(
      readSecrets({
        files: [],
        names: ['BIG'],
        env: { BIG: 'x'.repeat(5 * 1024 + 1) },
        reserved: NONE,
      }),
    ).rejects.toThrow(/over the 5120 bytes/u);
    await expect(
      readSecrets({ files: [file('__proto__=x\n')], names: [], env: {}, reserved: NONE }),
    ).rejects.toThrow(/__proto__/u);
  });
});

describe('one secret, as a command that sends that one alone reads it', () => {
  it('is the named one from the environment over the files, else the last file that sets it', async () => {
    const first = file('CRON_SECRET=first\n');
    const second = file('CRON_SECRET=second\n');
    const input = { name: 'CRON_SECRET', files: [first, second], reserved: NONE };

    await expect(
      readSecret({ ...input, names: ['CRON_SECRET'], env: { CRON_SECRET: 'env' } }),
    ).resolves.toBe('env');
    await expect(readSecret({ ...input, names: [], env: { CRON_SECRET: 'env' } })).resolves.toBe(
      'second',
    );
    await expect(
      readSecret({ ...input, files: [], names: ['CRON_SECRET'], env: {} }),
    ).resolves.toBeUndefined();
  });

  it('reads nothing else of the files, which no other variable of theirs can stop', async () => {
    const env = file('CLOUDFLARE_API_TOKEN=token\nDB=x\nCRON_SECRET=s3cret\n');
    const input = { files: [env], names: [], env: {}, reserved: reservedNames([{ name: 'DB' }]) };

    // Every secret of a deploy is held to what a Function may be given, and these are not.
    await expect(readSecrets(input)).rejects.toThrow(/CLOUDFLARE_API_TOKEN/u);
    await expect(readSecret({ ...input, name: 'CRON_SECRET' })).resolves.toBe('s3cret');
  });

  it('is held to what a Worker variable may be, as every secret is', async () => {
    const large = file(`CRON_SECRET=${'x'.repeat(6000)}\n`);

    await expect(
      readSecret({ name: 'CRON_SECRET', files: [large], names: [], env: {}, reserved: NONE }),
    ).rejects.toThrow(/over the 5120 bytes/u);
  });
});

describe('the credentials', () => {
  it('are read once and taken out of the environment, with every other credential', () => {
    const env: Record<string, string | undefined> = {
      CLOUDFLARE_API_TOKEN: ' token ',
      CLOUDFLARE_ACCOUNT_ID: 'account',
      CLOUDFLARE_API_KEY: 'key',
      CF_API_TOKEN: 'other',
      KEPT: 'yes',
    };

    expect(takeCredentials(env)).toStrictEqual({ apiToken: 'token', accountId: 'account' });
    expect(env).toStrictEqual({ KEPT: 'yes' });
  });

  it('are taken from every variable the installed Wrangler reads one from', () => {
    const wrangler = readFileSync(createRequire(import.meta.url).resolve('wrangler'), 'utf8');
    const read =
      /(?:process\d*\.env\.|(?:variable|deprecated)Name: ")((?:CF|CLOUDFLARE|WRANGLER)_\w*(?:ACCESS_CLIENT_ID|ACCOUNT_ID|EMAIL|HEADERS|JWT|KEY|PASSWORD|SECRET|TOKEN))\b/gu;
    const names = [...new Set(Array.from(wrangler.matchAll(read), ([, name]) => String(name)))];
    const env = Object.fromEntries(names.map((name) => [name, 'a credential']));

    expect(names).toContain('CLOUDFLARE_API_TOKEN');

    takeCredentials(env);

    // One left is one Wrangler has begun to read, for `CREDENTIAL_ENV` and the documentation's list.
    expect(env).toStrictEqual({});
  });

  it.each([
    'CF_PAGES_UPLOAD_JWT',
    'CLOUDFLARE_ACCESS_CLIENT_ID',
    'CLOUDFLARE_ACCESS_CLIENT_SECRET',
    'CLOUDFLARE_API_HEADERS',
    'CLOUDFLARE_CUSTOM_HEADERS',
    'TUNNEL_MANAGEMENT_TOKEN',
    'TUNNEL_TOKEN',
    'WRANGLER_BASIN_SQL_AUTH_TOKEN',
    'WRANGLER_CF_AUTHORIZATION_TOKEN',
  ])('are taken from %s, which no Function is given either', async (name) => {
    const env: Record<string, string | undefined> = { [name]: 'a credential' };

    expect(takeCredentials(env)).toBeUndefined();
    expect(env).toStrictEqual({});
    await expect(
      readSecrets({ files: [file(`${name}=x\n`)], names: [], env: {}, reserved: NONE }),
    ).rejects.toThrow(`${name} is a Cloudflare credential`);
  });

  it("leaves what is no credential of the account's", () => {
    const env = {
      CLOUDFLARE_AUTH_PROFILE: 'work',
      CLOUDFLARE_ENV: 'staging',
      CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_DB: 'postgres://localhost/shop',
      WRANGLER_LOG: 'debug',
    };

    takeCredentials(env);

    expect(Object.keys(env)).toHaveLength(4);
  });

  it('are nothing without a token', () => {
    expect(takeCredentials({ CLOUDFLARE_ACCOUNT_ID: 'account' })).toBeUndefined();
  });

  it('keep the account without a token, for a login to reach it with', () => {
    const env: Record<string, string | undefined> = {
      CLOUDFLARE_ACCOUNT_ID: ' account ',
      CF_API_KEY: 'key',
    };

    expect(takeEnvironmentCredentials(env)).toStrictEqual({
      apiToken: undefined,
      accountId: 'account',
    });
    expect(env).toStrictEqual({});
  });

  it('may be of every form Cloudflare gives them', () => {
    const id = '023e105f4ecef8ad9ca31a8372d0c353';

    expect(credentialsProblem({ apiToken: undefined, accountId: undefined })).toBeUndefined();
    // As they are made now, and as they were made before 2026.
    expect(
      credentialsProblem({ apiToken: `cfut_${'a1B-_'.repeat(8)}0123abcd`, accountId: id }),
    ).toBeUndefined();
    expect(credentialsProblem({ apiToken: 'a1B-_'.repeat(8), accountId: id })).toBeUndefined();
  });

  it.each([
    ['a line break', '\n'],
    ['a carriage return', '\r'],
    ['a null', '\0'],
    ['a control character', '\u{1}'],
    ['a character beyond ASCII', '\u{E9}'],
    ['a character beyond a byte', '\u{2026}'],
  ])('are refused with %s in the token, by its name and not its value', (_, character) => {
    const problem = credentialsProblem({
      apiToken: `cfut_secret${character}part`,
      accountId: 'account',
    });

    expect(problem).toMatch(/^CLOUDFLARE_API_TOKEN holds a character no request can carry/u);
    expect(problem).not.toMatch(/cfut_|secret|part/u);
  });

  it.each([
    ['a token', 'cfut_0123456789012345678901234567890123456789abcdef01'],
    ['a token of before 2026', '0123456789012345678901234567890123456789'],
    ['two lines', '023e105f4ecef8ad\n9ca31a8372d0c353'],
    ['a path', '../../user'],
  ])(
    'are refused with %s where the account is named, by its name and not its value',
    (_, value) => {
      const problem = credentialsProblem({ apiToken: undefined, accountId: value });

      expect(problem).toMatch(/^CLOUDFLARE_ACCOUNT_ID does not hold an account's id/u);
      expect(problem).not.toContain(value);
    },
  );
});
