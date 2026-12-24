/**
 * The Cloudflare credentials a deploy uses, taken out of this process's environment before
 * anything of the project's runs.
 *
 * A deploy runs the project's own code: its `upwind.config.ts`, which this process evaluates, and
 * its build, which is a child of it. Neither has any reason to reach Cloudflare, and either could —
 * a config file, a module it imports, a page rendered at build time. So the token is read once,
 * kept here, and deleted from `process.env`, the environment every child inherits, before any of
 * that runs. Every other variable a Cloudflare tool takes a credential from goes with it, read or
 * not: a key this command never uses is still a key the build has no business holding.
 *
 * It is a reduction, not a boundary. On Linux a process of the same user can read this one's
 * initial environment (`/proc/<pid>/environ`), and the token was in it. The boundary is a build run
 * where the token is not: `upwind deploy --build-only` in a job without it, and `--prebuilt` in a
 * job with it.
 *
 * Where the environment holds no token, a command that reaches the account takes a login of `cf` or
 * Wrangler instead (`login.ts`). That login stays where its CLI keeps it, in a file or the OS
 * keychain of the same user, and is read before anything of the project's runs.
 */

/** Where a deploy reads its API token. */
export const API_TOKEN_ENV = 'CLOUDFLARE_API_TOKEN';
/** Where a deploy reads the account to deploy to, when its configuration names none. */
export const ACCOUNT_ID_ENV = 'CLOUDFLARE_ACCOUNT_ID';

/**
 * Every variable a Cloudflare tool reads a credential from — `cf`, Wrangler, `cloudflared`, the
 * client of the API — taken out whether this reads it or not: a token, a key and the address it
 * goes with, an Access service token, a tunnel's token, and the headers a tool is told to send,
 * which may be any of these.
 */
const CREDENTIAL_ENV: ReadonlySet<string> = new Set([
  ACCOUNT_ID_ENV,
  API_TOKEN_ENV,
  'CF_ACCOUNT_ID',
  'CF_API_KEY',
  'CF_API_TOKEN',
  'CF_EMAIL',
  'CF_PAGES_UPLOAD_JWT',
  'CLOUDFLARE_ACCESS_CLIENT_ID',
  'CLOUDFLARE_ACCESS_CLIENT_SECRET',
  'CLOUDFLARE_API_HEADERS',
  'CLOUDFLARE_API_KEY',
  'CLOUDFLARE_API_USER_SERVICE_KEY',
  'CLOUDFLARE_CUSTOM_HEADERS',
  'CLOUDFLARE_EMAIL',
  'TUNNEL_MANAGEMENT_TOKEN',
  'TUNNEL_TOKEN',
  'WRANGLER_BASIN_SQL_AUTH_TOKEN',
  'WRANGLER_CF_AUTHORIZATION_TOKEN',
]);

/** The CLIs whose login a command can reach the account with, in the order it looks for one. */
export const LOGIN_CLIS = ['cf', 'wrangler'] as const;
export type LoginCli = (typeof LOGIN_CLIS)[number];

/** A login of `cf` or Wrangler: which CLI's, and the profile of it the project's directory uses. */
export interface CliLogin {
  readonly cli: LoginCli;
  readonly profile: string;
}

export interface CloudflareCredentials {
  /**
   * The API token, or what gives one for each request: a login's token expires within hours and is
   * renewed, and a build can take longer than one lasts.
   */
  readonly apiToken: string | (() => Promise<string>);
  /** The account named in the environment; the deploy asks the token which it may reach otherwise. */
  readonly accountId: string | undefined;
  /** The login the token is of; nothing for one from `CLOUDFLARE_API_TOKEN`. */
  readonly login?: CliLogin | undefined;
}

/** What the environment held of the credentials, whether it held a token or not. */
export interface EnvironmentCredentials {
  readonly apiToken: string | undefined;
  readonly accountId: string | undefined;
}

/** Visible ASCII, with nothing but spaces and tabs inside it. */
const HEADER_VALUE = /^[\u{21}-\u{7E}](?:[\t\u{20}-\u{7E}]*[\u{21}-\u{7E}])?$/u;

/**
 * Whether a header carries a value as it is written. Asked before a secret is put in one: Node
 * refuses a value with a line break in it by a message that holds the whole of it, and drops a
 * space or a line break at either end.
 */
export function carriedByHeader(value: string): boolean {
  return HEADER_VALUE.test(value);
}

/** What an account's id is made of, and how long one is at most: a token is longer. */
const ACCOUNT_ID = /^[\w-]{1,32}$/u;

function present(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === '' ? undefined : trimmed;
}

/**
 * Read the token and the account and take every credential variable out of the environment, in that
 * order. The account is kept without a token too: a login takes it where the token would have.
 */
export function takeEnvironmentCredentials(
  env: Record<string, string | undefined> = process.env,
): EnvironmentCredentials {
  const apiToken = present(env[API_TOKEN_ENV]);
  const accountId = present(env[ACCOUNT_ID_ENV]);
  for (const name of CREDENTIAL_ENV) {
    Reflect.deleteProperty(env, name);
  }
  return { apiToken, accountId };
}

/**
 * Why the environment's credentials can reach no account; nothing where they may. It names the
 * variable, and never says what is in it: a token pasted with another line is a token all the same,
 * and one set as the account's id would be in the path of every request, which failures are said by.
 */
export function credentialsProblem({
  apiToken,
  accountId,
}: EnvironmentCredentials): string | undefined {
  if (apiToken !== undefined && !carriedByHeader(apiToken)) {
    return `${API_TOKEN_ENV} holds a character no request can carry in a header, such as a line break; set it to the token alone`;
  }
  if (accountId !== undefined && !ACCOUNT_ID.test(accountId)) {
    return `${ACCOUNT_ID_ENV} does not hold an account's id, which is 32 letters and digits; set it to the id alone`;
  }
  return undefined;
}

/**
 * Read the credentials and take every credential variable out of the environment, in that order.
 * Nothing when no token was given: a run that only plans needs none.
 */
export function takeCredentials(
  env: Record<string, string | undefined> = process.env,
): CloudflareCredentials | undefined {
  const { apiToken, accountId } = takeEnvironmentCredentials(env);
  return apiToken === undefined ? undefined : { apiToken, accountId };
}

/** What a command that reaches the account says where it has nothing to reach it with. */
export const NO_CREDENTIALS =
  'CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used';

/** What a run calls the credentials it reaches the account with, in what it says. */
export function credentialsName(credentials: CloudflareCredentials): string {
  return credentials.login === undefined ? 'the API token' : `the ${credentials.login.cli} login`;
}

/** Whether a variable of this name is one a deploy never hands a Function, whatever it holds. */
export function isCredentialVariable(name: string): boolean {
  return CREDENTIAL_ENV.has(name) || name.startsWith('CLOUDFLARE_');
}
