import { areAuthKeys, authKeys, isAuthKey, UPWIND_AUTH_SECRET_ENV } from '@stayingupwind/core/paas';

import { envValue, isDevelopment, isProduction, isTest } from './environment.ts';

/**
 * What sessions and tokens are signed with, and where it is allowed to come from.
 *
 * Three sources, and the order between them is the whole design:
 *
 * 1. what the project wrote in its config — `secret`, or `secrets` for a project rotating keys;
 * 2. what the developer put in the environment — `BETTER_AUTH_SECRETS`, `BETTER_AUTH_SECRET`,
 *    `AUTH_SECRET`. The precedence between these and the config is Better Auth's own, and reading
 *    them is left to it (`authKeys` says what it will find);
 * 3. what upwind generated for a project that named none — `UPWIND_AUTH_SECRET`, kept in `.upwind/`
 *    by the CLI and read here last.
 *
 * The third exists so that a project being set up has sessions that survive a restart. It is also
 * what makes the first two meaningful: "did the developer configure a secret" is a question upwind
 * must be able to answer, and it could not if upwind's own answer were written to the same names
 * (`UPWIND_AUTH_SECRET_ENV` says the same thing from the other side).
 *
 * There is a fourth, and it is never used outside development: Better Auth has a key of its own for
 * a project that gives it none, which is the same in every copy of it. A run without a real key
 * signs nothing and says what to set (`keyless.ts`).
 */

/**
 * What the project itself said about its signing key, in either of the two places it can say it.
 *
 * Both, always, and that is the point of there being a type for it: `secrets` is how a project
 * rotates keys without invalidating what the old one signed, and a reading that saw only `secret`
 * would call such a project unconfigured — refusing to serve it in production, and shadowing its
 * rotation with a generated key in development.
 */
export interface ConfiguredSecret {
  readonly secret?: string | undefined;
  readonly secrets?: unknown;
}

/**
 * Did the developer name a signing key, anywhere they are allowed to name one?
 *
 * Whether a run may be stood in for and whether upwind's generated key is read both turn on it. An
 * empty value names nothing wherever it stands: `secret: process.env.MY_SECRET ?? ''` is how a
 * config reads a variable nobody has set yet.
 */
export function hasConfiguredSecret(options: ConfiguredSecret): boolean {
  return authKeys(envValue, options).some((key) => isAuthKey(key));
}

/**
 * The key of a test run that names none, made for the process and gone with it: a project's tests
 * sign people in with nothing configured, and have no session to keep for the next run.
 *
 * Made when it is asked for, and not here: a Function that imports this may not draw randomness while
 * its modules are evaluated.
 */
const testRun: { key?: string } = {};
function testKey(): string {
  testRun.key ??= `${crypto.randomUUID()}${crypto.randomUUID()}`;
  return testRun.key;
}

/**
 * The secret to hand Better Auth, or nothing to hand it — which leaves it reading the environment
 * itself, exactly as it would without this package in the way.
 *
 * Nothing is returned for a developer-set secret on purpose. Reading it here and passing it back
 * would put the value through one more place for no gain; leaving it means Better Auth's own
 * precedence is the one that applies, including any it grows later.
 */
export function resolveSecret(options: ConfiguredSecret): string | undefined {
  if (hasConfiguredSecret(options) || isProduction()) {
    return undefined;
  }
  return envValue(UPWIND_AUTH_SECRET_ENV) ?? (isTest() ? testKey() : undefined);
}

/**
 * Why this run may not sign anything, when it may not: outside development, every key Better Auth
 * would use has to be one somebody chose. One blank or public key in a rotation is enough to refuse,
 * since a session signed with it is accepted like any other.
 *
 * Said rather than thrown, because `next build` asks it too, on a machine that rightly has no key.
 */
export function missingProductionSecret(options: ConfiguredSecret): string | undefined {
  if (isDevelopment() || areAuthKeys(authKeys(envValue, options))) {
    return undefined;
  }
  return "@stayingupwind/auth: this run has no key to sign sessions with, so nothing that makes or reads one can answer. Set AUTH_SECRET in the deployment's environment to a long random value, such as `openssl rand -base64 32` prints. An empty value counts as none, and so does Better Auth's public default, in a rotation too; the key upwind keeps in .upwind/ is this machine's own and is deliberately not read here.";
}
