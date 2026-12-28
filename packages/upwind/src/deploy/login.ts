import { format } from 'node:util';

import type { AuthContext, CloudflareAuth } from '@cloudflare/workers-auth/cf';

import { ownVersion } from '../manifest.ts';
import {
  type CliLogin,
  type CloudflareCredentials,
  LOGIN_CLIS,
  type LoginCli,
} from './credentials.ts';

/**
 * A command's credentials where the environment holds no token: the login `cf auth login` or
 * `wrangler login` left on this machine.
 *
 * Read through `@cloudflare/workers-auth`, the package both CLIs keep their logins with, so a login
 * is found where its own CLI would find it — the profile `CLOUDFLARE_AUTH_PROFILE` names or the
 * project's directory is bound to (`cf auth activate`, `wrangler auth activate`), in the file or the
 * OS keychain it is kept in — and its token is renewed as that CLI renews it, the renewed one written
 * back for the CLI to go on with. Neither CLI prints its token for another program to take.
 *
 * `cf` is looked for first: it is the CLI Cloudflare is replacing Wrangler with. The first login
 * found is the one used. A login that is there and cannot be used — a token that cannot be renewed,
 * a keychain that cannot be read — ends the search with a warning, rather than letting the other
 * CLI's login, which may be someone else's or reach other accounts, deploy in its place.
 *
 * A login's token lasts an hour or so, and a build can take longer than that, so the token is asked
 * for before each request rather than once (`renewing`). What that brings with it is decided here:
 *
 * - A renewal that fails is tried again for as long as a request that does not reach Cloudflare is,
 *   and then fails the request it was for the same (`cloudflare/client.ts`): the steps after it are
 *   left as any failed request leaves them, and said as such. It is one more way for a request to
 *   fail, once an hour at most, not a step of its own between two.
 * - The renewed token is written back, as the CLI writes its own: a refresh token is good for one
 *   renewal, and one kept from the CLI would log the CLI out. The write is no more coordinated with
 *   a CLI run at the same moment than two runs of that CLI are with each other.
 * - A renewal reads the profile as it is then, so a login made again into it during a run is the
 *   one the rest of the run goes on with — on the account chosen at its start, whose own records,
 *   not the identity reaching it, are what the run checked.
 */

/**
 * How long before it expires a login's token is no longer sent. Its expiry is the one the CLI wrote,
 * reckoned on this machine's clock when the token arrived, so it can run slightly behind Cloudflare's.
 */
export const RENEW_MARGIN_MS = 30_000;

/** A login a CLI holds for a directory: its profile, and its token. */
export interface OpenedLogin {
  readonly profile: string;
  /** When the stored token expires, in milliseconds since the epoch; read again after a renewal. */
  expiresAt(): number | undefined;
  /** The stored token, renewed first where it has expired; nothing where it could not be renewed. */
  token(): Promise<string | undefined>;
}

/** Where a CLI keeps its logins. */
export interface LoginSource {
  readonly cli: LoginCli;
  /**
   * The login of the profile the CLI would use in `cwd`; nothing where that profile holds none, and
   * a rejection where it holds one that cannot be read.
   */
  open(cwd: string): Promise<OpenedLogin | undefined>;
}

export interface LoginLookup {
  /** The project's directory, which selects a CLI's profile where it is bound to one. */
  readonly cwd: string;
  /** The account the environment names, kept as a token's would be. */
  readonly accountId: string | undefined;
  /** Where to look, in order; a test gives its own. */
  readonly sources?: readonly LoginSource[] | undefined;
  readonly now?: (() => number) | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  /** Told why a login that is there cannot be used. */
  readonly warn?: ((message: string) => void) | undefined;
}

/** How a login is named in what a run says: its CLI, and its profile where that is not the default. */
export function describeLogin(login: CliLogin): string {
  return login.profile === 'default'
    ? `the ${login.cli} login`
    : `the ${login.cli} login of profile ${login.profile}`;
}

/** What logs in again to a login of this CLI and profile. */
function loginCommand(login: CliLogin): string {
  if (login.cli === 'cf') {
    return login.profile === 'default' ? 'cf auth login' : `cf auth create ${login.profile}`;
  }
  return login.profile === 'default' ? 'wrangler login' : `wrangler auth create ${login.profile}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function waitFor(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

interface Clock {
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
}

/**
 * What gives a login's token for each request: the one it has while that is not about to expire,
 * and a renewed one after. A CLI renews its token only once the token has expired, so one in its
 * last moments is waited out rather than sent. Requests made together share one renewal: a refresh
 * token is good for one renewal, and a second made with it would fail.
 */
function renewing(login: CliLogin, opened: OpenedLogin, clock: Clock): () => Promise<string> {
  let current: { readonly value: string; readonly expiresAt: number | undefined } | undefined;
  let renewal: Promise<string> | undefined;
  const renew = async (): Promise<string> => {
    const left = current?.expiresAt === undefined ? 0 : current.expiresAt - clock.now();
    if (left > 0) {
      await clock.sleep(left);
    }
    const value = await opened.token();
    if (value === undefined) {
      throw new Error(
        `${describeLogin(login)} has expired and could not be renewed: run \`${loginCommand(login)}\`, or set CLOUDFLARE_API_TOKEN`,
      );
    }
    current = { value, expiresAt: opened.expiresAt() };
    return value;
  };
  const renewOnce = async (): Promise<string> => {
    try {
      return await renew();
    } finally {
      renewal = undefined;
    }
  };
  return async () => {
    if (current?.expiresAt !== undefined && clock.now() < current.expiresAt - RENEW_MARGIN_MS) {
      return current.value;
    }
    renewal ??= renewOnce();
    return renewal;
  };
}

/**
 * The credentials of the first login found, its token checked now — renewed where it has expired —
 * so that one that cannot give a token is said before anything of the project's runs. Nothing where
 * no login is found, or where the one found cannot be used.
 */
export async function loginCredentials(
  lookup: LoginLookup,
): Promise<CloudflareCredentials | undefined> {
  const warn =
    lookup.warn ??
    ((message: string) => {
      console.warn(`upwind: warning: ${message}`);
    });
  const clock: Clock = { now: lookup.now ?? Date.now, sleep: lookup.sleep ?? waitFor };
  const sources = lookup.sources ?? cliSources();
  for (const source of sources) {
    let opened: OpenedLogin | undefined;
    try {
      opened = await source.open(lookup.cwd);
    } catch (error) {
      warn(`the ${source.cli} login could not be read: ${messageOf(error)}`);
      return undefined;
    }
    if (opened === undefined) {
      continue;
    }
    const login: CliLogin = { cli: source.cli, profile: opened.profile };
    const apiToken = renewing(login, opened, clock);
    try {
      await apiToken();
    } catch (error) {
      warn(messageOf(error));
      return undefined;
    }
    return { apiToken, accountId: lookup.accountId, login };
  }
  return undefined;
}

/** What each CLI's half of `@cloudflare/workers-auth` makes its login store with. */
interface CliAuth {
  readonly createAuth: (context: AuthContext) => CloudflareAuth;
  readonly createProfileStore: (context: Pick<AuthContext, 'logger'>) => {
    resolve(args: { readonly cwd: string }): string;
    /** Whether the profile's credentials are stored, in a file or the file a keychain unlocks. */
    readonly configs: { exists(profile: string): boolean };
  };
}

async function cliAuth(cli: LoginCli): Promise<CliAuth> {
  if (cli === 'cf') {
    const { createCfAuth, createCfProfileStore } = await import('@cloudflare/workers-auth/cf');
    return { createAuth: createCfAuth, createProfileStore: createCfProfileStore };
  }
  const { createWranglerAuth, createWranglerProfileStore } =
    await import('@cloudflare/workers-auth/wrangler');
  return { createAuth: createWranglerAuth, createProfileStore: createWranglerProfileStore };
}

function ignoreDebugging(): void {
  // The package's own debugging output, which says nothing a person deploying needs.
}

/**
 * What the package says, said as this command says things: its warnings — a keychain it fell back
 * from, credentials it moved into one — on stderr under the CLI's name, its progress there too, and
 * its debugging not at all.
 */
function loggerFor(cli: LoginCli): AuthContext['logger'] {
  const say = (write: (line: string) => void, prefix: string) => {
    return (...args: unknown[]): void => {
      write(`upwind: ${prefix}${cli}: ${format(...args)}`);
    };
  };
  return {
    debug: ignoreDebugging,
    info: say((line) => {
      console.error(line);
    }, ''),
    log: say((line) => {
      console.error(line);
    }, ''),
    warn: say((line) => {
      console.warn(line);
    }, 'warning: '),
    error: say((line) => {
      console.error(line);
    }, ''),
  };
}

/** Never called while a login is read and renewed; refused rather than asked of a person. */
function noQuestions(): Promise<never> {
  return Promise.reject(new Error('reading a login asks no question'));
}

/** A CLI's login store, as the CLI itself opens it. */
function cliSource(cli: LoginCli): LoginSource {
  return {
    cli,
    async open(cwd) {
      const { createAuth, createProfileStore } = await cliAuth(cli);
      const logger = loggerFor(cli);
      const profiles = createProfileStore({ logger });
      const profile = profiles.resolve({ cwd });
      if (!profiles.configs.exists(profile)) {
        return;
      }
      const auth = createAuth({
        logger,
        userAgent: `upwind/${(await ownVersion()) ?? 'unknown'}`,
        prompt: noQuestions,
        select: noQuestions,
        isNoDefaultValueProvidedError: () => false,
      });
      auth.setProfile(profile);
      // The store answers nothing, too, for a file it cannot read: one whose keychain key is gone,
      // or that no longer parses. That is a login that is there and cannot be used, not none.
      if (auth.readAuthCredentials()?.oauth_token === undefined) {
        throw new Error(
          `profile ${profile} is stored, and no token could be read from it; run \`${loginCommand({ cli, profile })}\`, or set CLOUDFLARE_API_TOKEN`,
        );
      }
      return {
        profile,
        expiresAt: () => {
          const at = Date.parse(auth.readAuthCredentials()?.expiration_time ?? '');
          return Number.isNaN(at) ? undefined : at;
        },
        token: () => auth.getOAuthTokenFromLocalState(),
      };
    },
  };
}

function cliSources(): readonly LoginSource[] {
  return LOGIN_CLIS.map((cli) => cliSource(cli));
}
