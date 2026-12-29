---
title: Auth reference
description: Every export of `@stayingupwind/auth`, the defaults `defineAuth` fills in, the route Upwind writes, the stand-in provider, the tables, and the environment variables it reads.
sidebar: Auth
---

`@stayingupwind/auth` is [Better Auth](https://better-auth.com) with four decisions already made: where it is served, what it signs with, where it stores data, and who signs people in. Each default applies only where you have not set that option yourself. This page lists every export and every rule. For a walkthrough, see [Auth](/docs/storage/auth).

::pm{type="install" pkg="@stayingupwind/auth better-auth"}

## Package

| Entry point                  | Exports                                                                                             |
| ---------------------------- | --------------------------------------------------------------------------------------------------- |
| `@stayingupwind/auth`        | `defineAuth`, `DEV_PROVIDER_ID`, `overrideProviders`, `ReplaceProviders`, `missingProductionSecret` |
| `@stayingupwind/auth/next`   | `toNextHandler`                                                                                     |
| `@stayingupwind/auth/client` | `createAuthClient`, `UPWIND_AUTH_BASE_PATH`, `DEV_PROVIDER_ID`                                      |

| Requirement                   | Value                                                                                              |
| ----------------------------- | -------------------------------------------------------------------------------------------------- |
| Peer dependency `better-auth` | `>=1.7.16 <2` since 0.10.0 (`>=1.7.0 <2` in 0.9.0). Install it in your app. Upwind uses that copy. |
| Peer dependency `next`        | `>=16.2.0 <17`                                                                                     |
| Router                        | App Router. A Pages Router-only project mounts the handler itself.                                 |
| Node.js                       | `>=24`                                                                                             |
| Dependency                    | `@stayingupwind/sdk`, for the default database                                                     |

Better Auth 1.7.32 and its dependencies add 1.1 MB to the app Function of a new app, and 0.85 MB more when a page imports the auth config too. The route is an ordinary Route Handler, so Better Auth is evaluated only by the first request that reaches it.

## defineAuth(options)

```ts
import { defineAuth } from '@stayingupwind/auth';

function defineAuth<O extends BetterAuthOptions>(options?: O): Auth<O>;
```

Returns `betterAuth(options)` with Upwind's defaults written into the keys you left out. Every other option is passed to Better Auth unchanged, so anything Better Auth documents works here. The return type is the `Auth` type of the options you declared, so `auth.api` and the client's inference reflect your own plugins.

| Option            | Default when you leave it out                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `basePath`        | `'/__upwind/auth'`. :badge[Next release]{tone="next"} With a Next.js `basePath`, the whole path: `'/docs/__upwind/auth'`                                                                                                                                                                                                                                                                                                                                         |
| `database`        | The project database: the only D1 database the run published, through `@stayingupwind/sdk/db` (`prepare`, `batch`, `exec`)                                                                                                                                                                                                                                                                                                                                       |
| `secret`          | `UPWIND_AUTH_SECRET`, when no signing key is configured and the run is not production. :badge[Next release]{tone="next"} In a test run without it, a random key. Otherwise left out.                                                                                                                                                                                                                                                                             |
| `socialProviders` | Unchanged, except in [zero-config](#local-development-and-the-stand-in-provider): each provider declared as an object gets `clientId` and `clientSecret` of `'upwind-development'` where it has none. :badge[Next release]{tone="next"} A provider may be declared without credentials, as `github: {}`. Outside zero-config, it gets those that `<PROVIDER>_CLIENT_ID`, `_CLIENT_SECRET` and `_CLIENT_KEY` hold; one that names any of its own is left as it is |
| `plugins`         | Your plugins, then `upwind-fake-oauth` (zero-config only, unless you declared it), then Better Auth's `nextCookies()` last (unless you declared it)                                                                                                                                                                                                                                                                                                              |
| `advanced`        | :badge[Next release]{tone="next"} `ipAddress.ipAddressHeaders: ['x-forwarded-for']`, the header in which Upwind writes [the visitor's address](/docs/concepts/requests#the-visitors-address), and `skipTrailingSlashes: true`, so that the routes answer with `trailingSlash: true` in `next.config`. Whatever you set in `advanced` or in its `ipAddress` is kept.                                                                                              |

A key counts as left out only when it is `undefined`. A provider set to `null` (Better Auth's way to turn one off) is left as it is. Plugins are matched by `id`, so a plugin you added yourself keeps the options you gave it.

```ts title="auth.ts"
import { defineAuth } from '@stayingupwind/auth';

export const auth = defineAuth({
  socialProviders: {
    github: {
      clientId: process.env.GITHUB_CLIENT_ID ?? '',
      clientSecret: process.env.GITHUB_CLIENT_SECRET ?? '',
    },
  },
});
```

### What counts as a configured signing key

A signing key is configured when any of these is set. An empty environment variable counts as unset. In the options of 0.10.0 and earlier, any value but `undefined` counts, `''` included. :badge[Next release]{tone="next"} A blank value and the default key in Better Auth's source count as unset too, in the options as in the environment.

| Where       | Name                                                         |
| ----------- | ------------------------------------------------------------ |
| Options     | `secret` or `secrets`                                        |
| Environment | `BETTER_AUTH_SECRET`, `AUTH_SECRET` or `BETTER_AUTH_SECRETS` |

`UPWIND_AUTH_SECRET` is not one of them. It is the development key that `upwind dev` and `upwind build` pass to the app, and it is read only when no key is configured and `NODE_ENV` is not `production`.

### Production

A run is production when `NODE_ENV` is exactly `production`. The adapter replaces the expression `process.env.NODE_ENV` with that value at build time, so this holds in every deployment.

- A deployment needs a configured signing key: Upwind's development key is never read there. Without one, the route answers `500` (see [toNextHandler](#tonexthandlerconfig)).
- :badge[Next release]{tone="next"} With `NODE_ENV` neither `development` nor `test`, an instance with no key, or with an unusable one in its rotation, answers nothing. `auth.handler`, every `auth.api` call and `auth.$context` reject with the message of [`missingProductionSecret`](#missingproductionsecretoptions), wherever they are used. Making the instance does not fail, so `next build` needs no key, and `auth.options` can be read, so Better Auth's CLI needs none for its migrations.
- Tables are never created in production.
- The stand-in provider is never added outside local development.
- On Cloudflare, each Function sets `NODE_ENV` to `production` before running your code. Better Auth reads that variable to enable rate limiting and `Secure` cookies and to reject the default key at any `basePath`. See [What production turns on](/docs/storage/auth#what-production-turns-on).

## Local development and the stand-in provider

With no OAuth credentials and no signing key, `defineAuth` adds a plugin, `upwind-fake-oauth`, that replaces your providers with stand-ins served by your own app. `signIn.social({ provider: 'github' })` then reaches a local sign-in page, not GitHub.

**Zero-config** applies when all of these are true:

| Condition                        | When it holds                                                                                                                                                        |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The run is local development     | `NODE_ENV` is `development` **and** `UPWIND_AUTH_LOCAL_DEV` is `1`                                                                                                   |
| No signing key is configured     | as [above](#what-counts-as-a-configured-signing-key)                                                                                                                 |
| No credential in the options     | No declared provider has a non-empty `clientId`, `clientSecret` or `clientKey` (a string, or an array with one non-empty string), and none is declared as a function |
| No credential in the environment | For no declared provider id is `<ID>_CLIENT_ID`, `<ID>_CLIENT_SECRET` or `<ID>_CLIENT_KEY` set (the id upper-cased: `GITHUB_CLIENT_ID`)                              |

`upwind dev` sets `UPWIND_AUTH_LOCAL_DEV` from the address its listening socket reports: `1` for a loopback address (`127.0.0.0/8` or `::1`), `0` for anything else, including a wildcard. `upwind dev` binds `127.0.0.1` by default, so the stand-in works out of the box. A `--hostname` that is not loopback turns it off even for visitors on the same machine, and a server started outside `upwind dev` never turns it on.

The sign-in page also checks the host on each request. It answers when every name in `Host` and `X-Forwarded-Host` is `localhost`, a name under `.localhost`, a loopback address or the `--hostname` of `upwind dev`. Any other request, such as one that came through a tunnel, gets a `404`, and the reason is logged at `warn` level.

### What the stand-in does

| Behaviour         | Detail                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider ids      | Each declared provider keeps its id and name. With none declared, there is one provider, id `upwind` (`DEV_PROVIDER_ID`), named "a provider you have not chosen yet".                                                                                                                                                                                                                 |
| Authorization URL | `<basePath>/fake/authorize?provider=<id>&state=<state>`, by default `/__upwind/auth/fake/authorize`                                                                                                                                                                                                                                                                                   |
| The page          | `GET` without `email` answers an HTML form, "upwind is standing in for &lt;name&gt;" (the provider's display name, such as `GitHub`), suggesting `dev@localhost`; `cache-control: no-store`                                                                                                                                                                                           |
| Signing in        | `GET` with `email` answers `302` to `<basePath>/callback/<id>?code=…&state=…`. The code is the identity, signed with HMAC-SHA-256 under the auth secret, and valid for 5 minutes.                                                                                                                                                                                                     |
| The user          | `email` as typed, `emailVerified: true`, `name` from the address's local part (`jane.doe@x` → `jane doe`). Account id `<provider>:<email>`.                                                                                                                                                                                                                                           |
| Refusals          | `404` with `cache-control: no-store` outside local development, for a request that is not for this machine, when called through `auth.api` without a request, for an unknown `provider`, or with an empty `state`                                                                                                                                                                     |
| Network           | None. The token exchange and the user-info call are function calls.                                                                                                                                                                                                                                                                                                                   |
| Log line          | When the auth instance starts, through Better Auth's logger at `info` level, which Better Auth's default `warn` level does not print (set `logger: { level: 'info' }` to see it): `upwind is standing in for github: this project has no OAuth credentials and no AUTH_SECRET, so no request leaves this machine. Set them and the real provider answers instead.` (the provider ids) |

The stand-in goes away as soon as any condition above stops holding, for example when you set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`. Your sign-in code does not change.

```tsx title="app/sign-in.tsx"
'use client';

import { DEV_PROVIDER_ID } from '@stayingupwind/auth/client';

import { authClient } from '../auth-client';

export function SignIn() {
  return (
    <button onClick={() => authClient.signIn.social({ provider: DEV_PROVIDER_ID })}>Sign in</button>
  );
}
```

## The route Upwind writes

When the project has an auth config, `upwind dev` and `upwind build` write a Route Handler that mounts it at `/__upwind/auth`.

| Item               | Value                                                                                                                                                                                                                                                                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth config        | `auth.ts`, `auth.tsx`, `auth.mts`, `auth.js`, `auth.jsx` or `auth.mjs` (first found, in that order) in the directory that holds `app` or `pages`: the project root, or `src`. Only in a project that has `@stayingupwind/auth` installed, or in a file that names it: the `auth.ts` of another library, such as Auth.js, is left alone. |
| Route file         | `<app>/%5F%5Fupwind/auth/[...all]/route.ts`, or `route.js` when the auth config is JavaScript. `%5F` keeps the folder routable, since folders starting with `_` are private.                                                                                                                                                            |
| When it is written | At the start of `upwind dev` and of `upwind build` (including on Vercel), if missing or if an unedited generated route needs updating                                                                                                                                                                                                   |
| Ownership          | Once you edit it, Upwind never writes it again. A hand-written route in the other language makes Upwind remove its own.                                                                                                                                                                                                                 |
| Removal            | Deleting the auth config removes the route on the next run, if it is still unchanged, and the folders it created if they are empty                                                                                                                                                                                                      |

```ts title="app/%5F%5Fupwind/auth/[...all]/route.ts" nocopy
// Generated by upwind, because this project has an auth config beside its app.
//
// It mounts that config at /__upwind/auth. Nothing here is precious: commit it, edit it,
// or delete the auth config and this file goes too. Once you have changed it, upwind leaves it alone.
import { toNextHandler } from '@stayingupwind/auth/next';

import * as config from '../../../../auth';

const { GET: handler } = toNextHandler(config);

export { handler as DELETE, handler as GET, handler as PATCH, handler as POST, handler as PUT };
```

:badge[Next release]{tone="next"} The route serves every method. Up to 0.10.0 it ends in `export const { GET, POST } = toNextHandler(config);`, so `PUT`, `PATCH` and `DELETE`, which some of Better Auth's plugins use, answer `405`. Write the last two statements as above to serve them.

**On 0.10.0, use `auth.ts` for TypeScript.** Upwind detects `auth.mts`, but Next.js 16.5.3 and TypeScript with `moduleResolution: "bundler"` cannot resolve the extensionless import above. Rename the file to `auth.ts` if you see `Can't resolve '../../../../auth'` or `TS2307`.

:badge[Next release]{tone="next"} For `auth.mts` only, Upwind imports `../../../../auth.mts` explicitly. A single `@ts-ignore` on that import lets it build with or without `allowImportingTsExtensions`. Renaming the config to or from `auth.mts` updates an unedited generated route on the next run. If you edited it, update the import yourself.

Upwind 0.10.0 removes `export const dynamic = 'force-dynamic'` from the route generated by 0.9.0 and earlier if you left it unchanged. Next.js rejects `dynamic` when `cacheComponents: true`. If you edited the route and use Cache Components, remove that line yourself.

Warnings the CLI prints, and keeps going:

| Message                                                                                                                                                                                         | When                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| ``upwind: <file> is not where Next.js looks for a root file — it reads them from <rootDir>, which is where `app` or `pages` is. Nothing reads it where it is, upwind included.``                | The auth config is in the root and `app` is in `src`, or the reverse.                                                         |
| ``upwind: <config> is an auth config, but this project has no `app` directory — mount it yourself, or give the config a base path of its own and /__upwind/auth stops being upwind's to serve`` | Pages Router only.                                                                                                            |
| `upwind: could not write <file>, so /__upwind/auth is served by whatever is there now (<reason>)`                                                                                               | The route could not be written.                                                                                               |
| `upwind: could not remove <file>, and <why>`                                                                                                                                                    | A generated route had to go (its auth config is gone, or a route in the other language replaces it) and could not be removed. |
| `upwind: could not keep a development auth secret in <file>, so sessions will not survive a restart (<reason>)`                                                                                 | `.upwind/auth/secret` could not be written.                                                                                   |
| `upwind: could not set this project's authentication up (<reason>)`                                                                                                                             | Anything else failed.                                                                                                         |

### The development secret

`upwind dev` and `upwind build` keep a key at `.upwind/auth/secret`: 32 random bytes, base64url-encoded, file mode `0600` (restored on every run). It is regenerated only if you delete it. It is passed to the app as `UPWIND_AUTH_SECRET`, so sessions survive a restart. It is never read in production, and a deployment never sees it.

### A base path of your own

If `basePath` differs from `/__upwind/auth`, the generated route answers `404`. Mount the handler with Better Auth's `toNextJsHandler` and set the same path on the client. In 0.10.0 and earlier, such a handler leaves [table creation](#tables) to you, even for the default D1 database in development.

:badge[Next release]{tone="next"} With a Next.js `basePath` such as `/docs`, name the whole path on both sides, `/docs/api/auth`, and leave the route file where it is. Next.js takes `/docs` off the request it hands a route, and `defineAuth`'s handler puts it back. In 0.10.0 and earlier, such a mount answers `404` to everything unless [your route puts it back](/docs/storage/auth#your-own-base-path).

```ts title="auth.ts"
import { defineAuth } from '@stayingupwind/auth';

export const auth = defineAuth({ basePath: '/api/auth' });
```

```ts title="app/api/auth/[...all]/route.ts"
import { toNextJsHandler } from 'better-auth/next-js';

import { auth } from '../../../../auth';

export const { GET, POST, PUT, PATCH, DELETE } = toNextJsHandler(auth);
```

```ts title="auth-client.ts"
import { createAuthClient } from '@stayingupwind/auth/client';

export const authClient = createAuthClient({ basePath: '/api/auth' });
```

With a Next.js `basePath` of `/docs`, use `/docs/api/auth` in both calls above. The file stays at `app/api/auth/[...all]/route.ts`.

:badge[Next release]{tone="next"} To keep automatic table creation for the default D1 database in development, replace the route file above with this one. Pass the same `basePath` to all three calls, including the Next.js prefix if you have one. Open that path followed by `/get-session` before a page calls `auth.api`.

```ts title="app/api/auth/[...all]/route.ts"
import { toNextHandler } from '@stayingupwind/auth/next';

import { auth } from '../../../../auth';

export const { GET, POST } = toNextHandler({ auth }, { basePath: '/api/auth' });
```

## toNextHandler(config)

```ts
import { toNextHandler } from '@stayingupwind/auth/next';

type RouteHandler = (request: Request) => Promise<Response>;
function toNextHandler(
  config: Record<string, unknown>,
  options?: { readonly basePath: string },
): Readonly<Record<'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT', RouteHandler>>;
```

Takes the auth config module's namespace and returns one handler under the name of each method. :badge[Next release]{tone="next"} `PUT`, `PATCH` and `DELETE` are among them; in 0.10.0 and earlier, only `GET` and `POST` are. :badge[Next release]{tone="next"} `options.basePath` names a path of your own that you mount the handler at, the Next.js `basePath` included; 0.10.0 and earlier take no second argument. On each request the handler does the following, in order:

| Step | Check                                                                                                                                                                                       | Answer when it fails                                                                                                                                                                                                                                      |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `config.auth`, else `config.default`, is an object with a `handler` function and an `options` object                                                                                        | `500`, `text/plain; charset=utf-8`, `cache-control: no-store`: ``@stayingupwind/auth: the auth config beside this app exports no Better Auth instance. Export it as `auth`, or as the module's default:`` followed by `export const auth = defineAuth();` |
| 2    | The auth instance's `basePath` is exactly `/__upwind/auth`. :badge[Next release]{tone="next"} Or that path with the Next.js `basePath` in front, or the path you gave as `options.basePath` | `404`, empty, `cache-control: no-store`                                                                                                                                                                                                                   |
| 3    | The run has a signing key, where it needs one                                                                                                                                               | `500`, same headers, the message of [`missingProductionSecret`](#missingproductionsecretoptions)                                                                                                                                                          |
| 4    | —                                                                                                                                                                                           | `auth.handler(request)`. In development, the tables are created first (see [Tables](#tables))                                                                                                                                                             |

A plain `betterAuth(…)` export works too if it sets the matching `basePath` explicitly.

## missingProductionSecret(options)

```ts
function missingProductionSecret(options: {
  secret?: string;
  secrets?: unknown;
  basePath?: string;
}): string | undefined;
```

Returns `undefined` in development, and in a run with a [configured signing key](#what-counts-as-a-configured-signing-key). Otherwise it returns why the run cannot sign. The text is that of the next release:

```text nocopy
@stayingupwind/auth: this run has no key to sign sessions with, so nothing that makes or reads one can answer. Set AUTH_SECRET in the deployment's environment to a long random value, such as `openssl rand -base64 32` prints. An empty value counts as none, and so does Better Auth's public default, in a rotation too; the key upwind keeps in .upwind/ is this machine's own and is deliberately not read here.
```

:badge[Next release]{tone="next"} If you pass `basePath`, the message names that path.

## overrideProviders(replace)

```ts
type ReplaceProviders = (ctx: AuthContext) => readonly OAuthProvider[];
function overrideProviders(replace: ReplaceProviders): Pick<BetterAuthPlugin, 'init'>;
```

The `init` half of a Better Auth plugin that replaces the context's `socialProviders` with what `replace` returns, after Better Auth has built your declared providers. Spread it into a plugin of your own to replace every step of an OAuth flow: the authorization URL, the code exchange and the user-info call. The stand-in provider is built on it.

```ts
import { overrideProviders } from '@stayingupwind/auth';
import type { BetterAuthPlugin } from 'better-auth';

export const onlyGithub = (): BetterAuthPlugin => ({
  id: 'only-github',
  ...overrideProviders((ctx) => ctx.socialProviders.filter((p) => p.id === 'github')),
});
```

## DEV_PROVIDER_ID

```ts
const DEV_PROVIDER_ID = 'upwind';
```

The provider id of the stand-in when you declared no providers. Exported from both `@stayingupwind/auth` and `@stayingupwind/auth/client`; the client copy imports nothing else.

## createAuthClient(options)

```ts
import { createAuthClient } from '@stayingupwind/auth/client';

// createBetterAuthClient is `createAuthClient` from 'better-auth/react'
type ClientOptions = NonNullable<Parameters<typeof createBetterAuthClient>[0]>;
function createAuthClient<O extends ClientOptions>(
  options?: O,
): ReturnType<typeof createBetterAuthClient<O>>;
const UPWIND_AUTH_BASE_PATH: '/__upwind/auth';
```

`better-auth/react`'s `createAuthClient` with `basePath` defaulting to `/__upwind/auth`. :badge[Next release]{tone="next"} With a Next.js `basePath`, the default has it in front, as the server's has. A `basePath` you pass wins; `basePath: undefined` gets the default. Every other option is Better Auth's. To use Better Auth's client directly, pass `UPWIND_AUTH_BASE_PATH`:

```ts title="auth-client.ts"
import { UPWIND_AUTH_BASE_PATH } from '@stayingupwind/auth/client';
import { createAuthClient } from 'better-auth/react';

export const authClient = createAuthClient({ basePath: UPWIND_AUTH_BASE_PATH });
```

## Tables

Upwind creates Better Auth's tables by running its migrations, but only when:

- the run is not production, and
- `database` is the default project database (not one you configured).

:badge[Next release]{tone="next"} The database's first query waits for them, whatever makes it: the generated route, a handler you mounted yourself, `auth.api` or `auth.$context`. They run once per auth instance and process, so a plugin you add to `auth.ts` gets its tables too. If they fail, the error reaches whoever asked, and the next query tries again. With the default options the tables are `user`, `session`, `account` and `verification`, with indexes on `session.userId`, `account.userId` and `verification.identifier`.

In 0.10.0 and earlier, only `toNextHandler` migrates, before the first request it handles at `/__upwind/auth`. `auth.api` in a page or an action does not, and neither does a handler you mounted yourself. Better Auth checks the schema on an instance's first query and keeps a mismatch until a migration on that instance, so whatever is asked before such a request answers `Database schema mismatch` (`Missing tables user, session, account, verification`) until the dev server restarts.

A database you configured, and every deployed database, is yours to migrate with Better Auth's CLI. The default database is the run's only D1 database, so the [SDK's rule](/docs/reference/sdk#errors) applies: with none or more than one, the first query throws.

Better Auth checks the tables in production too, once in each isolate. The first auth call there waits for two round trips to D1, one after the other, even for a visitor with no session. `advanced: { database: { validateSchema: false } }` leaves the check out. A missing table then shows as the error of the query that needs it (`no such table: user`), and not as `Database schema mismatch` with what to do about it.

## Environment variables

| Variable                                                   | Read by                            | Effect                                                                                                                                                                                                   |
| ---------------------------------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_SECRET`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_SECRETS` | `@stayingupwind/auth`, Better Auth | A configured signing key: turns off zero-config and the development secret. Required in production.                                                                                                      |
| `<PROVIDER>_CLIENT_ID`, `_CLIENT_SECRET`, `_CLIENT_KEY`    | `@stayingupwind/auth`              | Any one, for a declared provider, turns off zero-config. Pass the values to the provider in your options. :badge[Next release]{tone="next"} A provider declared without credentials gets them from here. |
| `NODE_ENV`                                                 | `@stayingupwind/auth`, Better Auth | `production` turns on the production rules                                                                                                                                                               |
| `BETTER_AUTH_URL`                                          | Better Auth                        | The base URL, when `baseURL` is not set. Better Auth asks for one of them in production, rather than taking the address from each request.                                                               |
| `UPWIND_AUTH_SECRET`                                       | `@stayingupwind/auth`              | Internal. The development secret `upwind dev` and `upwind build` pass in.                                                                                                                                |
| `UPWIND_AUTH_LOCAL_DEV`                                    | `@stayingupwind/auth`              | Internal. `1` when `upwind dev` is bound to loopback; required for the stand-in.                                                                                                                         |
| `UPWIND_AUTH_LOCAL_HOST`                                   | `@stayingupwind/auth`              | Internal. When `upwind dev` binds to loopback, its `--hostname` is one of the names the stand-in provider's page accepts.                                                                                |

Empty values count as unset. See [Environment variables reference](/docs/reference/environment-variables) for every variable Upwind reads.

## Related

::::cards
:::card{title="Auth" href="/docs/storage/auth"}
Add sign-in to an app, step by step.
:::

:::card{title="SDK reference" href="/docs/reference/sdk"}
The database lookup the default `database` uses.
:::

:::card{title="Dev server" href="/docs/develop/dev-server"}
`upwind dev`, its address and the `/__upwind` paths.
:::
::::
