import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  getEncryptedAuthConfigFilePath as cfEncryptedLoginPath,
  writeAuthConfigFile as writeCfLogin,
} from '@cloudflare/workers-auth/cf';
import { writeAuthConfigFile as writeWranglerLogin } from '@cloudflare/workers-auth/wrangler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LoginCli } from '../../src/deploy/credentials.ts';
import {
  describeLogin,
  type LoginSource,
  loginCredentials,
  type OpenedLogin,
  RENEW_MARGIN_MS,
} from '../../src/deploy/login.ts';

/**
 * A deploy's credentials where the environment holds no token: the login of `cf` or Wrangler, the
 * first found, its token renewed as it expires.
 */

const HOUR = 3_600_000;

/** A CLI's login that gives the tokens it is handed, one per renewal, each lasting an hour. */
function loginOf(
  cli: LoginCli,
  options: { profile?: string; tokens?: (string | undefined)[]; now?: () => number } = {},
) {
  const tokens = [...(options.tokens ?? ['token-1', 'token-2', 'token-3'])];
  const now = options.now ?? (() => 0);
  let expiresAt: number | undefined;
  const opened = {
    profile: options.profile ?? 'default',
    expiresAt: () => expiresAt,
    token: vi.fn(() => {
      const token = tokens.shift();
      expiresAt = token === undefined ? undefined : now() + HOUR;
      return Promise.resolve(token);
    }),
  } satisfies OpenedLogin;
  const source = {
    cli,
    open: vi.fn(() => Promise.resolve<OpenedLogin | undefined>(opened)),
  } satisfies LoginSource;
  return { source, opened };
}

function noLogin(cli: LoginCli) {
  return { cli, open: vi.fn(() => Promise.resolve(undefined)) } satisfies LoginSource;
}

describe('the login a deploy takes where no token is set', () => {
  it("is cf's, where both CLIs hold one, with the account the environment names", async () => {
    const cf = loginOf('cf');
    const wrangler = loginOf('wrangler');
    const warn = vi.fn();
    const credentials = await loginCredentials({
      cwd: '/project',
      accountId: 'account-1',
      sources: [cf.source, wrangler.source],
      warn,
    });

    expect(credentials).toMatchObject({
      accountId: 'account-1',
      login: { cli: 'cf', profile: 'default' },
    });
    expect(cf.source.open).toHaveBeenCalledWith('/project');
    expect(wrangler.source.open).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("is Wrangler's where cf holds none", async () => {
    const wrangler = loginOf('wrangler', { profile: 'work' });
    const credentials = await loginCredentials({
      cwd: '/project',
      accountId: undefined,
      sources: [noLogin('cf'), wrangler.source],
    });

    expect(credentials?.login).toStrictEqual({ cli: 'wrangler', profile: 'work' });
    expect(credentials?.accountId).toBeUndefined();
  });

  it('is nothing, and said of nothing, where neither CLI holds one', async () => {
    const warn = vi.fn();

    await expect(
      loginCredentials({
        cwd: '/project',
        accountId: undefined,
        sources: [noLogin('cf'), noLogin('wrangler')],
        warn,
      }),
    ).resolves.toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it("stops at a login it cannot read, rather than taking the other CLI's in its place", async () => {
    const wrangler = loginOf('wrangler');
    const warn = vi.fn();
    const unreadable: LoginSource = {
      cli: 'cf',
      open: () => Promise.reject(new Error('`secret-tool` is required for OS keyring storage')),
    };

    await expect(
      loginCredentials({
        cwd: '/project',
        accountId: undefined,
        sources: [unreadable, wrangler.source],
        warn,
      }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      'the cf login could not be read: `secret-tool` is required for OS keyring storage',
    );
    expect(wrangler.source.open).not.toHaveBeenCalled();
  });

  it('stops at a login whose token cannot be renewed, and says how to log in again', async () => {
    const cf = loginOf('cf', { profile: 'work', tokens: [undefined] });
    const wrangler = loginOf('wrangler');
    const warn = vi.fn();

    await expect(
      loginCredentials({
        cwd: '/project',
        accountId: undefined,
        sources: [cf.source, wrangler.source],
        warn,
      }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      'the cf login of profile work has expired and could not be renewed: run `cf auth create work`, or set CLOUDFLARE_API_TOKEN',
    );
    expect(wrangler.source.open).not.toHaveBeenCalled();
  });

  it('is named by its CLI, and by its profile where that is not the default', () => {
    expect(describeLogin({ cli: 'wrangler', profile: 'default' })).toBe('the wrangler login');
    expect(describeLogin({ cli: 'cf', profile: 'work' })).toBe('the cf login of profile work');
  });
});

/** The token function a login's credentials give, on a clock its sleeps move. */
async function tokenOf(login: ReturnType<typeof loginOf>, clock: { now: () => number }) {
  const sleep = vi.fn((ms: number) => {
    const at = clock.now() + ms;
    clock.now = () => at;
    return Promise.resolve();
  });
  const credentials = await loginCredentials({
    cwd: '/project',
    accountId: undefined,
    sources: [login.source],
    now: () => clock.now(),
    sleep,
  });
  const { apiToken } = credentials ?? {};
  if (typeof apiToken !== 'function') {
    throw new TypeError('a login gives its token through a function');
  }
  return { apiToken, sleep };
}

describe("a login's token", () => {
  it('is the same one while it lasts, and asked of the CLI once for it', async () => {
    const clock = { now: () => 0 };
    const login = loginOf('cf', { now: () => clock.now() });
    const { apiToken, sleep } = await tokenOf(login, clock);
    clock.now = () => HOUR - RENEW_MARGIN_MS - 1;

    await expect(apiToken()).resolves.toBe('token-1');
    await expect(apiToken()).resolves.toBe('token-1');
    expect(login.opened.token).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('is renewed once it has expired, as a build longer than its life leaves it', async () => {
    const clock = { now: () => 0 };
    const login = loginOf('cf', { now: () => clock.now() });
    const { apiToken, sleep } = await tokenOf(login, clock);
    clock.now = () => 2 * HOUR;

    await expect(apiToken()).resolves.toBe('token-2');
    expect(sleep).not.toHaveBeenCalled();

    clock.now = () => 2 * HOUR + 1;

    await expect(apiToken()).resolves.toBe('token-2');
    expect(login.opened.token).toHaveBeenCalledTimes(2);
  });

  it('is not sent in its last moments: they are waited out, and the renewed one sent', async () => {
    const clock = { now: () => 0 };
    const login = loginOf('wrangler', { now: () => clock.now() });
    const { apiToken, sleep } = await tokenOf(login, clock);
    clock.now = () => HOUR - 10_000;

    await expect(apiToken()).resolves.toBe('token-2');
    expect(sleep).toHaveBeenCalledExactlyOnceWith(10_000);
  });

  it('is renewed once for requests made together, since a refresh token renews once', async () => {
    const clock = { now: () => 0 };
    const login = loginOf('cf', { now: () => clock.now() });
    const { apiToken } = await tokenOf(login, clock);
    clock.now = () => 2 * HOUR;

    await expect(Promise.all([apiToken(), apiToken(), apiToken()])).resolves.toStrictEqual([
      'token-2',
      'token-2',
      'token-2',
    ]);
    expect(login.opened.token).toHaveBeenCalledTimes(2);
  });

  it('fails a request, saying how to log in again, where it can no longer be renewed', async () => {
    const clock = { now: () => 0 };
    const login = loginOf('wrangler', { now: () => clock.now(), tokens: ['token-1'] });
    const { apiToken } = await tokenOf(login, clock);
    clock.now = () => 2 * HOUR;

    await expect(apiToken()).rejects.toThrow(
      'the wrangler login has expired and could not be renewed: run `wrangler login`, or set CLOUDFLARE_API_TOKEN',
    );
  });
});

/** A token that has not expired, so reading it reaches no auth server. */
function unexpired(token: string) {
  return {
    oauth_token: token,
    refresh_token: `${token}-refresh`,
    expiration_time: new Date(Date.now() + HOUR).toISOString(),
    scopes: ['account:read', 'workers:write'],
  };
}

/** The login found for a project, and the token it gives; nothing of either where there is none. */
async function tokenFound(project: string) {
  const credentials = await loginCredentials({
    cwd: project,
    accountId: undefined,
    warn: (message) => {
      throw new Error(message);
    },
  });
  const apiToken = credentials?.apiToken;
  return {
    login: credentials?.login,
    token: typeof apiToken === 'function' ? await apiToken() : apiToken,
  };
}

describe('the logins the CLIs keep', () => {
  let home: string;

  beforeEach(() => {
    home = mkdtempSync(path.join(tmpdir(), 'upwind-login-home-'));
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
    vi.stubEnv('XDG_CONFIG_HOME', path.join(home, '.config'));
    vi.stubEnv('APPDATA', path.join(home, 'AppData', 'Roaming'));
    vi.stubEnv('CLOUDFLARE_AUTH_PROFILE', undefined);
    vi.stubEnv('CLOUDFLARE_AUTH_USE_KEYRING', 'false');
    vi.stubEnv('CLOUDFLARE_API_TOKEN', undefined);
    vi.stubEnv('WRANGLER_API_ENVIRONMENT', undefined);
    vi.stubEnv('CLOUDFLARE_API_ENVIRONMENT', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });

  it('looks for a stored login on a standard dry run but skips it on a static dry run', () => {
    writeCfLogin(unexpired('cf-token'));
    const cli = path.join(import.meta.dirname, '../../src/cli.ts');
    const dryRun = (...flags: string[]) => {
      return spawnSync(process.execPath, [cli, 'deploy', home, '--dry-run', ...flags], {
        encoding: 'utf8',
        env: { ...process.env, UPWIND_TELEMETRY_DISABLED: '1' },
      });
    };
    const standard = dryRun();
    const report = dryRun('--static-assets', '--json');

    expect(standard.stderr).toContain('reaching the account with');
    expect(report.stderr).not.toContain('reaching the account with');
    expect(JSON.parse(report.stdout)).toMatchObject({ stage: 'refused-before-build' });
  });

  it("are read where each CLI keeps them, cf's first", async () => {
    writeWranglerLogin(unexpired('wrangler-token'));

    await expect(tokenFound(home)).resolves.toStrictEqual({
      login: { cli: 'wrangler', profile: 'default' },
      token: 'wrangler-token',
    });

    writeCfLogin(unexpired('cf-token'));

    await expect(tokenFound(home)).resolves.toStrictEqual({
      login: { cli: 'cf', profile: 'default' },
      token: 'cf-token',
    });
  });

  it('are of the profile CLOUDFLARE_AUTH_PROFILE names', async () => {
    writeCfLogin(unexpired('default-token'));
    writeCfLogin(unexpired('work-token'), 'work');
    vi.stubEnv('CLOUDFLARE_AUTH_PROFILE', 'work');

    await expect(tokenFound(home)).resolves.toStrictEqual({
      login: { cli: 'cf', profile: 'work' },
      token: 'work-token',
    });
  });

  it("stop at one stored that cannot be read, rather than taking Wrangler's", async () => {
    writeWranglerLogin(unexpired('wrangler-token'));
    // A login kept in the keychain's file, read where the keychain is not: no token comes of it.
    const encrypted = cfEncryptedLoginPath();
    mkdirSync(path.dirname(encrypted), { recursive: true });
    writeFileSync(encrypted, '{}');
    const warn = vi.fn();

    await expect(
      loginCredentials({ cwd: home, accountId: undefined, warn }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      'the cf login could not be read: profile default is stored, and no token could be read from it; run `cf auth login`, or set CLOUDFLARE_API_TOKEN',
    );
  });

  it('are none where neither CLI has logged in', async () => {
    await expect(tokenFound(home)).resolves.toStrictEqual({ login: undefined, token: undefined });
  });
});
