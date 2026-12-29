import { UPWIND_AUTH_BASE_PATH } from '@stayingupwind/core/paas';
import type { BetterAuthOptions } from 'better-auth';

import { asAsked, servedAt } from './base-path.ts';
import { missingProductionSecret } from './secret.ts';

/**
 * The route upwind writes, and the only thing in it.
 *
 * `upwind dev` and `upwind build` put a short route handler under `app` that imports the
 * project's auth config and hands the whole module to this. Everything that could be decided from
 * the config is decided here, at request time. A hand-written route has the same said of it, once it
 * names the path it is mounted at.
 *
 * Three decisions, in order:
 *
 * 1. **Whose config is it.** A module exporting `auth`, or exporting one by default. Both, because
 *    both are things people write, and a package that only accepted one would be a package whose
 *    first instruction is to rename something.
 * 2. **Is this route still the right place.** A config that set a `basePath` of its own is mounted
 *    wherever it says by whoever wrote that, and this route answers nothing — it exists because
 *    `/__upwind/auth` was the default, and it steps aside the moment it is not. Not an error:
 *    a `404` from a path that is genuinely not serving anything.
 * 3. **Can it answer at all.** A production run with no signing key is told so, once, in a message
 *    naming the variable to set — rather than serving sessions signed with a key that was never
 *    meant to leave one machine.
 *
 * Nothing above runs at module evaluation. This route is one entry among a deployment's, loaded on
 * the first request that reaches it (`@stayingupwind/runtime`), and everything it pulls in — Better
 * Auth, the project's config, whatever that config imports — is evaluated then and not before. A
 * request that never touches authentication never pays for any of it.
 */

/** As much of a Better Auth instance as serving one requires. */
interface MountableAuth {
  readonly handler: (request: Request) => Promise<Response>;
  readonly options: BetterAuthOptions;
}

/** What Next.js calls for each method it was handed. */
type RouteHandler = (request: Request) => Promise<Response>;

/** A configuration this cannot serve is this application's fault, not the caller's. */
const STATUS_MISCONFIGURED = 500;

/**
 * Both halves are checked, not just the handler: everything below reads `options` off this, and an
 * object with a `handler` and nothing else would get past a looser test and then fail on a property
 * — which reads as a bug in this package rather than as the "that is not a Better Auth instance"
 * that it is.
 */
function isMountable(value: unknown): value is MountableAuth {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as { handler?: unknown; options?: unknown };
  return (
    typeof candidate.handler === 'function' &&
    typeof candidate.options === 'object' &&
    candidate.options !== null
  );
}

/** A refusal with a reason a developer can act on, and headers that keep it out of every cache. */
function refuse(message: string): Response {
  return new Response(message, {
    status: STATUS_MISCONFIGURED,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** Nothing is served here, in the shape a path serving nothing has. */
function notFound(): Response {
  return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
}

/**
 * The auth object a config module exports, or nothing.
 *
 * `auth` first, because it is what Better Auth's own documentation names and what every example
 * writes; `default` after it, for a module whose subject is the one thing it exports.
 */
function authOf(config: Record<string, unknown>): MountableAuth | undefined {
  for (const value of [config['auth'], config['default']]) {
    if (isMountable(value)) {
      return value;
    }
  }
  return undefined;
}

/**
 * What an auth instance may say of where it is served, for a route to be that place.
 *
 * Under a `basePath` of `next.config` there are two ways to say where the route upwind writes is: as a
 * browser asks for it, and as the route sees it.
 */
function placesOf(basePath: string | undefined): readonly string[] {
  return basePath === undefined ? [UPWIND_AUTH_BASE_PATH, servedAt()] : [basePath];
}

async function answer(
  config: Record<string, unknown>,
  places: readonly string[],
  request: Request,
): Promise<Response> {
  const mounted = authOf(config);
  if (mounted === undefined) {
    return refuse(
      `@stayingupwind/auth: the auth config beside this app exports no Better Auth instance. Export it as \`auth\`, or as the module's default:\n\n  export const auth = defineAuth();\n`,
    );
  }
  // Compared to what the config says and to nothing else. A config with no base path at all is a
  // plain `betterAuth(…)`, whose own default is `/api/auth` — so this route is not where it is
  // mounted, and serving it here would hand Better Auth a request under a prefix it would strip
  // the wrong number of segments from. `defineAuth` always writes one, so the only configs this
  // turns away are the ones that really are mounted somewhere else.
  const { basePath } = mounted.options;
  if (basePath === undefined || !places.includes(basePath)) {
    return notFound();
  }
  const missing = missingProductionSecret(mounted.options);
  if (missing !== undefined) {
    return refuse(missing);
  }
  return mounted.handler(asAsked(request, basePath));
}

/**
 * What a Next.js route handler exports, for the module a config file is: one handler, under each
 * method Better Auth's own Next.js integration mounts.
 *
 * `GET` and `POST` are all that Better Auth itself uses, and a plugin may use any: a directory that is
 * kept in step over SCIM changes a user with `PUT` or `PATCH` and removes one with `DELETE`. To a
 * method its route does not export, Next.js answers `405` before Better Auth hears of it.
 */
export function toNextHandler(
  config: Record<string, unknown>,
  options?: { readonly basePath: string },
): Readonly<Record<'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT', RouteHandler>> {
  const handler: RouteHandler = async (request) =>
    answer(config, placesOf(options?.basePath), request);
  return { DELETE: handler, GET: handler, PATCH: handler, POST: handler, PUT: handler };
}
