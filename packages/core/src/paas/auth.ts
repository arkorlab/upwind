/**
 * The one path under upwind's prefix that belongs to the application.
 *
 * `/__upwind` is upwind's (`dev.ts`): the front door answers it, the adapter reserves it inside
 * Next.js's routing, and nothing a project writes can be reached through it. This is the exception,
 * and it is deliberate — authentication is the project's, and it is served by a route the project
 * builds, but the path it is served at is upwind's to choose so that a project starting out has one
 * less thing to name.
 *
 * So the prefix has two halves now, and both sides of the seam import from here: the front door
 * hands this subtree to Next.js instead of answering it, and the adapter's reservation leaves the
 * same subtree out. If either drifted, a request would arrive at the half that does not serve it —
 * or, worse, at both: the reservation sends `/__upwind/…` to the front door, and a front door that
 * handed it back to Next.js would be a loop with a request in it.
 */

/**
 * Where an application's authentication is served, unless it says otherwise.
 *
 * Under upwind's prefix rather than at `/api/auth`, so that it cannot collide with a route the
 * project has or will write, and so that the handler can be put there without asking. A project
 * that sets a base path of its own takes the mounting back (`@stayingupwind/auth`), and then
 * nothing here applies to it: the paths it chose are the application's own.
 */
export const UPWIND_AUTH_BASE_PATH = '/__upwind/auth';

/**
 * The signing key upwind generated for a project that named none, as the application reads it off
 * the environment.
 *
 * A name of its own, and not `AUTH_SECRET`, for one reason: what decides whether a project is
 * configured at all is whether the *developer* set `BETTER_AUTH_SECRET` or `AUTH_SECRET`
 * (`@stayingupwind/auth`). A generated value written to either of those names would answer that
 * question with its own existence — upwind would provide a secret, see a secret, and conclude the
 * project was configured. So the generated one is kept apart and read last.
 *
 * `upwind dev` and `upwind build` write it; it is kept under `.upwind/`, beside the project's local
 * storage, because it is the same kind of thing — this machine's own, rebuilt by deleting it, and
 * never a deployment's. A deployment sets `AUTH_SECRET` and this is not read at all.
 */
export const UPWIND_AUTH_SECRET_ENV = 'UPWIND_AUTH_SECRET';

/** Set by the dev listener only after its actual bind address is known to be loopback. */
export const UPWIND_AUTH_LOCAL_DEV_ENV = 'UPWIND_AUTH_LOCAL_DEV';

/**
 * The name the dev listener was asked for (`--hostname`), set beside the attestation above and only
 * with it. A request says which name it came under, and the stand-in provider answers one that is
 * this machine's own: a loopback address, `localhost`, or this one (`@stayingupwind/auth`).
 */
export const UPWIND_AUTH_LOCAL_HOST_ENV = 'UPWIND_AUTH_LOCAL_HOST';

/**
 * The key Better Auth signs with when it is given none. Its source has it for anybody to read, so
 * what it signs proves nothing about who wrote it: to upwind it is no key.
 */
const PUBLIC_DEFAULT_KEY = 'better-auth-secret-12345678901234567890';

/** Keys under rotation, written `2:new,1:old`, the one that signs first. */
const ROTATION_ENV = 'BETTER_AUTH_SECRETS';

/** Every variable Better Auth reads a key from, any one of which will do. */
export const AUTH_SECRET_ENVS: readonly string[] = [
  'AUTH_SECRET',
  'BETTER_AUTH_SECRET',
  ROTATION_ENV,
];

/** The two places an auth config names keys of its own, as Better Auth's options have them. */
export interface AuthKeyOptions {
  readonly secret?: unknown;
  readonly secrets?: unknown;
}

/** The keys of a rotation as the environment writes one, or nothing where it has none. */
function rotationIn(list: string): readonly { readonly value: string }[] | undefined {
  if (list === '') return undefined;
  // An entry with no version is a mistake, and is kept whole for Better Auth to say so.
  return list.split(',').map((entry) => ({ value: entry.slice(entry.indexOf(':') + 1) }));
}

/**
 * Every key Better Auth would sign or verify with, given this environment and this config, by its
 * own precedence. As they stand, blank or public, for the two questions below.
 *
 * One reading for the package that will not run without a key and for the CLI that warns of a
 * deployment without one: with two, a deployment could pass the one and be refused by the other.
 */
export function authKeys(
  read: (name: string) => string | undefined,
  { secret, secrets }: AuthKeyOptions = {},
): readonly unknown[] {
  const single = [secret, read('BETTER_AUTH_SECRET'), read('AUTH_SECRET')].find(Boolean);
  const rotation = secrets ?? rotationIn(read(ROTATION_ENV) ?? '');
  if (rotation === undefined) {
    return single === undefined ? [] : [single];
  }
  const keys = Array.isArray(rotation)
    ? rotation.map((entry) => (entry as { value?: unknown } | null)?.value)
    : [rotation];
  // Beside a rotation, the single key still opens what was sealed before there was one. Better Auth
  // itself leaves out the public default there, and nothing else.
  return single === undefined || single === PUBLIC_DEFAULT_KEY ? keys : [...keys, single];
}

/** Is this a key a session may be signed with, and not a blank one or the public default? */
export function isAuthKey(key: unknown): boolean {
  const written = typeof key === 'string' ? key.trim() : '';
  return written !== '' && written !== PUBLIC_DEFAULT_KEY;
}

/** May an application sign with these: is there one, and is each of them a key? */
export function areAuthKeys(keys: readonly unknown[]): boolean {
  return keys.length > 0 && keys.every((key) => isAuthKey(key));
}

/**
 * Is `pathname` the authentication base path, or a path under it?
 *
 * `/__upwind/authorize` is neither — the same rule as `isUpwindInternalPath`, for the same reason:
 * a prefix match alone would take a path from whichever side does not own it.
 *
 * The path as written, and no normalising. An escaped spelling of this subtree — `/__upwind/%61uth`
 * — is not this subtree, and the reason is on the other side of the seam: the adapter excludes this
 * path from its reservation through a rewrite pattern, and a rewrite's `source` is matched raw. It
 * can name `auth`; it cannot name every encoding of `auth`. A caller that normalised here while the
 * reservation did not would send the request round between the two. `upwind dev` says the same thing
 * from its end (`serve.ts`).
 */
export function isUpwindAuthPath(pathname: string): boolean {
  return pathname === UPWIND_AUTH_BASE_PATH || pathname.startsWith(`${UPWIND_AUTH_BASE_PATH}/`);
}
