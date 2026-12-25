import { UPWIND_AUTH_LOCAL_DEV_ENV } from '@stayingupwind/core/paas';

/**
 * The environment, as this package reads it.
 *
 * One function, because every reading here has to agree about the same two things. An empty string
 * is nothing: a `.env` line written as `AUTH_SECRET=` is a variable somebody meant to fill in and
 * has not, and treating it as a value would mean signing sessions with the empty string and deciding
 * that the project was configured. And the answer is always `string | undefined`, never the variable
 * itself, so nothing downstream can accidentally carry a secret's *presence* around as a boolean it
 * later re-reads.
 *
 * `process.env` and not a binding: a Function's text and secret bindings are what workerd puts
 * there, a development server has the project's `.env` there, and Better Auth reads its own
 * configuration from the same place. One environment, read one way.
 */

/** A variable's value, or nothing for one that is absent or empty. */
export function envValue(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value === '' ? undefined : value;
}

/** A loopback-bound upwind dev listener attests this; an ordinary Next server does not. */
export function isLocalDevelopment(): boolean {
  return (
    (process.env as { NODE_ENV?: string }).NODE_ENV === 'development' &&
    envValue(UPWIND_AUTH_LOCAL_DEV_ENV) === '1'
  );
}

/**
 * Is this a production run?
 *
 * `NODE_ENV`, which Next.js sets itself — `development` under a dev server, `production` in a build
 * and in everything a build produced.
 *
 * Read as `process.env.NODE_ENV` and deliberately not through `envValue` above, because this one is
 * a *substitution* before it is a variable. `@stayingupwind/adapter` builds a Function with
 * `'process.env.NODE_ENV': '"production"'` defined, so that exact expression becomes the string
 * before the bundle is written, and nothing about the run can change what this answers. A computed
 * `process.env[name]` is an expression no bundler can replace: it answers what the environment of the
 * run says. A Function puts `NODE_ENV` there as it starts, for the packages that read it that way —
 * Better Auth's own `isProduction` does, and takes a run that says nothing for a development one —
 * and the safeguards here do not rest on anything having been put anywhere.
 *
 * The cast is what lets the expression be written at all: `ProcessEnv` is an index signature, and
 * this repository forbids reaching through one by property name. Casting to a type that declares the
 * name makes it an ordinary property read, and an ordinary property read is what compiles to the
 * expression the bundler is looking for.
 *
 * Only the exact production value enables production guards. The identity issuer separately
 * requires the exact development value and the listener's local-development attestation above.
 */
export function isProduction(): boolean {
  return (process.env as { NODE_ENV?: string }).NODE_ENV === 'production';
}
