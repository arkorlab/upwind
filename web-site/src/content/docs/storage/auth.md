---
title: Authentication
sidebar: Authentication
description: Sign users in with Better Auth and `@stayingupwind/auth` — an `auth.ts` beside your app, a route written for you, a local stand-in for OAuth providers, tables in the project's database, and what production needs.
---

`@stayingupwind/auth` is [Better Auth](https://better-auth.com) with its setup done for you. You write one file, `auth.ts`, beside your app, and `upwind dev` serves a working sign-in: no client ID, no client secret, no `AUTH_SECRET`, no database to create and no route to mount. Until you have real OAuth credentials, Upwind stands in for the provider on your machine, so you can sign in as any address you type. Everything else is Better Auth exactly as its documentation describes it. This page covers setting it up, what is filled in for you and when, the stand-in, the database, and what to do before production.

## Before you begin

- **Next.js 16.2 or later, with the App Router.** A project with only `pages/` gets no route written for it.
- **Node.js 24.10 or later**, as for the rest of Upwind.
- **`@stayingupwind/auth` and `better-auth` 1.7.16 or later, below 2.** Upwind 0.10.0 raises the minimum version of this peer dependency because earlier 1.7 releases have [known vulnerabilities](https://better-auth.com/blog/security-release-2026-11-03). Install `better-auth` in your project so Upwind can use it.

  ::pm{type="install" pkg="@stayingupwind/auth better-auth"}

- **`@stayingupwind/auth` from the same release as `upwind`.** It stores users in the project's D1 database through `@stayingupwind/sdk`, which it depends on.

:::prompt{title="Add sign-in with Better Auth" description="Paste into a coding agent in an app that runs `upwind dev`. It adds GitHub sign-in that works locally with no credentials, a sign-in button, and a page that shows the session."}
Add sign-in to this Next.js app with `@stayingupwind/auth` (Better Auth, set up by Upwind).

1. Install `@stayingupwind/auth` (same version as `upwind`) and `better-auth` (1.7.16 or later, below 2) with this project's package manager.
2. Create `auth.ts` in the directory that holds `app` (the project root, or `src` if `app` is under `src`): `export const auth = defineAuth({ socialProviders: { github: { clientId: process.env.GITHUB_CLIENT_ID ?? '', clientSecret: process.env.GITHUB_CLIENT_SECRET ?? '' } } })`, importing `defineAuth` from `@stayingupwind/auth`. Do not set `basePath`, `secret` or `database`.
3. Create `lib/auth-client.ts` exporting `authClient = createAuthClient()` from `@stayingupwind/auth/client`.
4. Create `app/account/sign-in-button.tsx`, a client component (`'use client'`) whose button calls `authClient.signIn.social({ provider: 'github', callbackURL: '/account' })`, and `app/account/page.tsx`, a page with an async Server Component inside `<Suspense>`. That component awaits `connection()` from `next/server`, reads `await auth.api.getSession({ headers: await headers() })` (`headers` from `next/headers`) and shows the user's email, or the button when there is no session.
5. Start the dev script in the background and wait for `http://localhost:3000/__upwind/health` to answer 200. Fetch `http://localhost:3000/__upwind/auth/get-session` once and confirm it answers 200 (this first auth request creates the tables) before anything requests `/account`. Confirm that `app/%5F%5Fupwind/auth/[...all]/route.ts` now exists, and that `http://localhost:3000/account` answers 200. Stop the server.

Do not edit the generated route file, and do not add `AUTH_SECRET` or OAuth credentials to any file. Tell me to open `/account` and sign in by typing any email address on the page that says "upwind is standing in for GitHub". Report the files you created and anything the dev server printed starting with `upwind`.
:::

## Set it up

:::steps
1. Write `auth.ts`

   Put it beside `app`, in the project root or in `src/` when your app is under `src/`. Use `auth.ts` or `auth.tsx` for TypeScript. On 0.10.0, if the generated route fails with `Can't resolve '../../../../auth'` or `TS2307`, [rename `auth.mts` to `auth.ts`](/docs/reference/auth#the-route-upwind-writes). For JavaScript you can use `auth.js`, `auth.jsx` or `auth.mjs`. Export the instance as `auth` or as the module's default.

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

   `defineAuth(options)` takes Better Auth's options and returns what `betterAuth(options)` returns, with the gaps filled (see [What is filled in](#what-is-filled-in)). Its types are your declaration's: `auth.api` and your plugins' endpoints are typed as you declared them.

   :badge[Next release]{tone="next"} For those two variables, `github: {}` is enough: a provider declared without credentials gets the ones the environment has under its name. In 0.11.0 and earlier its type refuses that, and nothing reads the variables for you.

2. Start `upwind dev`

   On start, `upwind dev` finds the config and writes a route that serves it at `/__upwind/auth`. Adding or removing `auth.ts` while it runs restarts it.

3. Create the client

   ```ts title="lib/auth-client.ts"
   import { createAuthClient } from '@stayingupwind/auth/client';

   export const authClient = createAuthClient();
   ```

   It is `createAuthClient` from `better-auth/react`, with `basePath` defaulting to `/__upwind/auth` instead of Better Auth's `/api/auth`. Pass any of Better Auth's client options, plugins included.

4. Sign in

   ```tsx title="app/account/sign-in-button.tsx"
   'use client';

   import { authClient } from '@/lib/auth-client';

   export function SignInButton() {
     return (
       <button
         onClick={() => authClient.signIn.social({ provider: 'github', callbackURL: '/account' })}
       >
         Sign in with GitHub
       </button>
     );
   }
   ```

   ```tsx title="app/account/page.tsx"
   import { headers } from 'next/headers';
   import { connection } from 'next/server';
   import { Suspense } from 'react';

   import { auth } from '@/auth';

   import { SignInButton } from './sign-in-button';

   export default function Account() {
     return (
       <Suspense fallback={<p>One moment…</p>}>
         <Session />
       </Suspense>
     );
   }

   async function Session() {
     await connection();
     const session = await auth.api.getSession({ headers: await headers() });
     if (session === null) return <SignInButton />;
     return <p>Signed in as {session.user.email}</p>;
   }
   ```

   The `<Suspense>` lets the rest of the page answer before the session is read. With [`cacheComponents`](/docs/deploy/cache-components), which a new Next.js 16.5 app has on, the build requires it, and `connection()` keeps the session out of every prerender.

   :badge[Next release]{tone="next"} The first query creates the tables, from `auth.api` in a page as from the route (see [The database](#the-database)). In 0.11.0 and earlier, only a request to `/__upwind/auth` does. So in a new project, open `/__upwind/auth/get-session` once before the first page that calls `auth.api`: Better Auth keeps the schema mismatch it finds, and such a page answers `Database schema mismatch … Missing tables user, session, account, verification` until `upwind dev` restarts.
:::

## Check who is asking, where you write

A Server Action and a Route Handler are public endpoints. Anyone who can reach the app can call them, with any arguments, whatever your pages show: a form hidden from signed-out visitors protects nothing. So each one that reads or changes anything not meant for everyone checks the session itself, first:

- **Take the user from the session**, never from an argument or a form field. `session.user.id` is who is asking; a `userId` the caller sent is whoever they say they are.
- **Refuse without a session**: answer 401 from a Route Handler, or throw from a Server Action. Answer 403 when the user is signed in but may not do this.
- **Build keys and paths on the server**, from the user's id and your own records, not from what the caller sent.

```ts title="lib/session.ts"
import { headers } from 'next/headers';

import { auth } from '@/auth';

/** The signed-in user, for a Server Action. Throws when there is none. */
export async function currentUser() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (session === null) throw new Error('Sign in first');
  return session.user;
}
```

In a Route Handler, pass the request's headers instead: `auth.api.getSession({ headers: request.headers })`, and answer 401 when it is `null`.

### Only some users

What only some users may do — set a notice for the whole site, approve an order — needs more than a session. One way that needs no plugin is a list of administrators' email addresses in an environment variable, trusted only when the provider has verified the address:

```ts title="lib/admin.ts"
import { auth } from '@/auth';

/** The session, when its user is an administrator: a verified address in ADMIN_EMAILS (comma-separated). */
export async function adminSession(requestHeaders: Headers) {
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (session === null || !session.user.emailVerified) return null;
  const admins = (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((address) => address.trim().toLowerCase())
    .filter((address) => address !== '');
  return admins.includes(session.user.email.toLowerCase()) ? session : null;
}
```

Call it with `request.headers` in a Route Handler and with `await headers()` (from `next/headers`) in a Server Action. Locally, [the stand-in provider](#the-stand-in-provider) marks every address you type as verified, so typing an address that is in `ADMIN_EMAILS` signs you in as an administrator; with a real provider, the address must be one the provider has verified. When a list is not enough, Better Auth's admin plugin gives users roles.

## The route

`upwind dev` and `upwind build` write this file for an App Router project with an auth config. They can update it while it is still unedited.

```ts title="app/%5F%5Fupwind/auth/[...all]/route.ts"
// Generated by upwind, because this project has an auth config beside its app.
//
// It mounts that config at /__upwind/auth. Nothing here is precious: commit it, edit it,
// or delete the auth config and this file goes too. Once you have changed it, upwind leaves it alone.
import { toNextHandler } from '@stayingupwind/auth/next';

import * as config from '../../../../auth';

const { GET: handler } = toNextHandler(config);

export { handler as DELETE, handler as GET, handler as PATCH, handler as POST, handler as PUT };
```

- **`%5F%5Fupwind`** is Next.js's own escape for `__upwind`: a folder whose name starts with `_` is private to Next.js and routes nothing.
- **Commit the file.** Once you edit it, Upwind leaves it alone. With a JavaScript config the file is `route.js`.
- **It goes when the config goes.** Delete `auth.ts` and the next run removes the route — if you have not changed it.
- **The route works with Cache Components.** Upwind 0.10.0 omits the `dynamic` setting that Next.js rejects with `cacheComponents: true`. If you edited a route generated by 0.9.0, remove its `export const dynamic = 'force-dynamic'` line before enabling Cache Components. Every request still reaches the handler.
- :badge[Next release]{tone="next"} With `auth.mts`, the generated route imports `../../../../auth.mts`. If you previously edited the route, [update the import yourself](/docs/reference/auth#the-route-upwind-writes).
- :badge[Next release]{tone="next"} **It serves every method.** Better Auth's own endpoints use `GET` and `POST`; plugins such as SCIM also use `PUT`, `PATCH` and `DELETE`. Up to 0.11.0 the file ends in `export const { GET, POST } = toNextHandler(config);`, and the other methods answer 405. Write its last two statements as above to serve them.
- **`toNextHandler(config)`** returns `{ GET, POST }`, one handler under both names. :badge[Next release]{tone="next"} It has `PUT`, `PATCH` and `DELETE` too. It takes the module's `auth` export, or its default, and answers:

| Case                                          | Answer                                                                                                                                              |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| The module exports no Better Auth instance    | `500`: ``@stayingupwind/auth: the auth config beside this app exports no Better Auth instance. Export it as `auth`, or as the module's default: …`` |
| The instance's `basePath` is not this route's | `404`: it is mounted somewhere else (see [Your own base path](#your-own-base-path)).                                                                |
| A production run with no signing key          | `500`, in a text that names the variable to set (see [The signing key](#the-signing-key)).                                                          |
| Otherwise                                     | Better Auth's own answer. In development, the tables are created first (see [The database](#the-database)).                                         |

The route is evaluated by the first request to `/__upwind/auth` and by no other: a request that never touches authentication never loads Better Auth. It does add to the app Function's size: 1.1 MB in a new app, for Better Auth 1.7.32 and its dependencies, and 0.85 MB more once a page imports `auth.ts` too. That is download and parse, not work at request time.

A project with only `pages/` gets a warning instead: ``upwind: <path to auth.ts> is an auth config, but this project has no `app` directory — mount it yourself, …``. An `auth.ts` in the other root (the project root when `app` is under `src/`, or the reverse) is read by nothing, and `upwind dev` says so.

### Your own base path

If you choose a `basePath` other than `/__upwind/auth`, mount the handler yourself and set the same path on the client.

```ts title="auth.ts"
import { defineAuth } from '@stayingupwind/auth';

export const auth = defineAuth({ basePath: '/api/auth' });
```

```ts title="app/api/auth/[...all]/route.ts"
import { toNextJsHandler } from 'better-auth/next-js';

import { auth } from '@/auth';

export const { GET, POST, PUT, PATCH, DELETE } = toNextJsHandler(auth);
```

```ts title="lib/auth-client.ts"
import { createAuthClient } from '@stayingupwind/auth/client';

export const authClient = createAuthClient({ basePath: '/api/auth' });
```

**In 0.11.0 and earlier, create the [tables](#the-database) before anyone signs in**, in development too: Better Auth's `toNextJsHandler` does not have them made. :badge[Next release]{tone="next"} The first query creates them, whichever route it comes from.

On 0.11.0, this route file has them made for the default D1 database in development. Pass the same `basePath` to all three calls, and open that path followed by `/get-session` before a page calls `auth.api`.

```ts title="app/api/auth/[...all]/route.ts"
import { toNextHandler } from '@stayingupwind/auth/next';

import { auth } from '@/auth';

export const { GET, POST } = toNextHandler({ auth }, { basePath: '/api/auth' });
```

:badge[Next release]{tone="next"} **Under a Next.js `basePath`**, say `/docs`, there is nothing to set: auth is served at `/docs/__upwind/auth`, the client asks there, and a provider sends the browser back there. To mount it yourself, name the whole path on both halves, `basePath: '/docs/api/auth'`, and leave the route file in `app/api/auth/`.

In 0.11.0 and earlier, a provider sends the browser back to a path without `/docs`. There, mount it yourself with the whole path, and have your route put `/docs` back in front of the path in `request.url` before it hands the request to `auth.handler`, which otherwise answers 404.

To use Better Auth's client directly, take the path from the package, with your Next.js `basePath` in front of it if you have one:

```ts
import { UPWIND_AUTH_BASE_PATH } from '@stayingupwind/auth/client';
import { createAuthClient } from 'better-auth/react';

export const authClient = createAuthClient({ basePath: UPWIND_AUTH_BASE_PATH });
```

## What is filled in

`defineAuth` fills four things, each only if you have not set it:

|                     | Default                                                        | Set it yourself with                                                                                                                                                                                |
| ------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where it is served  | `basePath: '/__upwind/auth'`, and the route is written for you | `basePath`, and mount it yourself                                                                                                                                                                   |
| What it signs with  | In development, a key Upwind keeps in `.upwind/`               | `secret` or `secrets`, or `AUTH_SECRET`, `BETTER_AUTH_SECRET` or `BETTER_AUTH_SECRETS` in the environment                                                                                           |
| What it stores in   | The project's one D1 database                                  | `database`                                                                                                                                                                                          |
| Who signs people in | In local development without credentials, Upwind's stand-in    | `clientId` and `clientSecret` on the provider. :badge[Next release]{tone="next"} Or, for a provider declared without them, `<PROVIDER>_CLIENT_ID` and `<PROVIDER>_CLIENT_SECRET` in the environment |

It also adds two plugins, after yours: the stand-in provider when it is in use, and Better Auth's `nextCookies` (last, as that plugin requires), unless you added it yourself. :badge[Next release]{tone="next"} And it sets two `advanced` options you left out: the header Better Auth reads the visitor's address in (see [The rate limit](#the-rate-limit)), and `skipTrailingSlashes`, without which every auth route is a 404 in a project with `trailingSlash: true`. Every other option passes through untouched.

### The signing key

- **In development, without a key of yours,** `upwind dev` keeps one in `.upwind/auth/secret`: 32 random bytes, written once with permissions only you can read, and handed to the app as `UPWIND_AUTH_SECRET`. Sessions survive restarts. Delete the file to sign everyone out.
- **A key of yours always wins**, wherever you put it: `secret` or `secrets` in the config, or `AUTH_SECRET`, `BETTER_AUTH_SECRET` or `BETTER_AUTH_SECRETS` in the environment. Better Auth reads them by its own precedence; Upwind's key is then not used at all.
- **In production, Upwind's key is never read**, so every deployment needs a key of yours. :badge[Next release]{tone="next"} Without one, whatever makes or reads a session fails with an error that names the variable to set: the route, a handler you mounted yourself, and `auth.api` in a page, a Server Action or a proxy. It fails when it is first asked, so `next build` needs no key.
- :badge[Next release]{tone="next"} **An empty or blank value is no key**, in the config or in the environment, and neither is the default key in Better Auth's source. A run with `NODE_ENV=test` and no key of yours signs with a random one.

### The rate limit

In production, Better Auth limits how often one visitor may ask: three sign-ins in ten seconds, for example. It counts by the address in `x-forwarded-for`, where Upwind itself writes [the visitor's address](/docs/concepts/requests#the-visitors-address). Its [`rateLimit`](https://better-auth.com/docs/concepts/rate-limit) option changes the limits.

- **On Workers, each isolate counts for itself**, because the counts are in memory. `rateLimit: { storage: 'database' }` keeps one count for all of them, in a table named `rateLimit`, and reads and writes the database on every auth request.
- **Behind a proxy on the Node.js server** there is no address, and all visitors share one count until you [name the header your proxy writes](/docs/deploy/node#the-visitors-address).

In 0.9.0 and earlier, a deployment on Cloudflare has no limit unless you set `rateLimit: { enabled: true }`.

## The stand-in provider

In local development, with no OAuth credentials and no signing key of yours, `signIn.social({ provider: 'github' })` does not reach GitHub. It reaches a page Upwind serves at `/__upwind/auth/fake/authorize`:

> **upwind is standing in for GitHub**
>
> This is not GitHub. Nothing here reaches it, and no account of yours is involved.
>
> Sign in as `dev@localhost` — **Continue**

The page names the provider by its display name (Better Auth's `GitHub` for `github`). Type any address and press Continue: you are signed in as that user, a new one the first time. Type another to get a second account to test with.

- **It keeps your provider's name.** The stand-in is the provider called `github`, so your code calls `signIn.social({ provider: 'github' })` in development and in production alike, and nothing changes when the credentials arrive.
- **Nothing leaves your machine.** The authorization page is local, and the token exchange and user lookup are function calls, not requests. There is nothing to register and no callback URL to allow.
- **The user** gets a name made from the address's local part, and a verified email. The code the page issues is signed and expires after five minutes.
- **It says so** when the auth instance starts, through Better Auth's logger at the `info` level: `upwind is standing in for github: this project has no OAuth credentials and no AUTH_SECRET, so no request leaves this machine. Set them and the real provider answers instead.` Better Auth's default level is `warn`, so the line appears only with `logger: { level: 'info' }` in the config.
- **With no providers declared**, it answers to the id `upwind`:

  ```ts
  import { DEV_PROVIDER_ID } from '@stayingupwind/auth/client';

  import { authClient } from '@/lib/auth-client';

  await authClient.signIn.social({ provider: DEV_PROVIDER_ID }); // 'upwind'
  ```

### When it is used

All of these must hold, and any one missing turns it off:

| Condition                         | What it means                                                                                                   |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| A development run                 | Only `upwind dev` listening on a loopback address (its default, `127.0.0.1`), with `NODE_ENV` `development`     |
| No signing key                    | No `secret` or `secrets`, and none of `AUTH_SECRET`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_SECRETS`                |
| No credentials in the config      | No provider with a non-empty `clientId`, `clientSecret` or `clientKey`, and none declared as a function         |
| No credentials in the environment | None of `<PROVIDER>_CLIENT_ID`, `_CLIENT_SECRET`, `_CLIENT_KEY` for a declared provider (`GITHUB_CLIENT_ID`, …) |

A signing key turns it off because it means you have decided how authentication works; Upwind replacing your provider after that would be Upwind deciding it knew better. It is never switched on in a production run, and refuses if it somehow is.

`upwind dev` binds `127.0.0.1` by default, and an explicit non-loopback or wildcard `--hostname` turns the stand-in off, for local visitors too; a server started outside `upwind dev` never has it.

A tunnel or a forwarded port brings visitors from elsewhere to a loopback address too. So the page answers a request for this machine alone: one that names `localhost`, a name under it, a loopback address or the `--hostname` you gave, both in `Host` and in any `X-Forwarded-Host`. Under another name it is a `404`, and `upwind dev` logs the name. To sign in from there, set real credentials and a signing key. Set them before you open a raw TCP tunnel, too: a client behind one can write any `Host` it likes.

## The database

By default, users, sessions and accounts are stored in the project's D1 database — the one `@stayingupwind/sdk/db` finds, under the same rule: exactly one must be published. If you haven't named a database in your configuration, Upwind provides `UPWIND_D1` locally. See [Database (D1)](/docs/storage/database).

- **In development, the tables are created for you**: Better Auth's migrations run against the project's database and create `user`, `session`, `account` and `verification`, with their indexes, and what your plugins need. This happens only in development, and only for the project's database.
- :badge[Next release]{tone="next"} **The first query creates them**, wherever it comes from: the route, a handler you mounted yourself, or `auth.api` in a page, a Server Action or a proxy. In 0.11.0 and earlier, only a request to `/__upwind/auth` does, and on 0.11.0 one to [a route you mounted with `toNextHandler`](#your-own-base-path). Open `/__upwind/auth/get-session` once before a page reads the session, and before you give auth a path of its own. Otherwise Better Auth finds no tables, keeps that finding, and answers `Database schema mismatch` until `upwind dev` restarts.
- **A `database` you set yourself is yours to migrate.** Upwind runs no DDL against a database a team may share.
- **A deployed Function never migrates.** Create the tables in a deployed database yourself before people sign in: with Better Auth's own CLI, or by applying the same statements development produced (`select sql from sqlite_master where sql is not null` in the local database lists the tables and indexes; leave out `_cf_METADATA`, which is the local runtime's own) as in [Create your tables](/docs/storage/database#create-your-tables).
- **Where no D1 database is published** — Vercel, a host without one, or the native Node.js target — set `database` yourself, as Better Auth's documentation describes.

## Before production

:::steps
1. A signing key

   Set `AUTH_SECRET` (or `BETTER_AUTH_SECRET`) in the deployment's environment, as a secret: a long random value, such as `openssl rand -base64 32` prints, and never the one in `.upwind/`.

2. Real credentials

   Register an OAuth app with each provider, with the callback URL Better Auth documents for it under your base path (`https://<your host>/__upwind/auth/callback/github` for GitHub at the default path), and give the deployment `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` — the config above reads them.

3. The tables

   Create them in the deployed database (see [The database](#the-database)). Better Auth checks them on the first auth call of each isolate, which costs that call two round trips to D1. [Tables](/docs/reference/auth#tables) says how to leave the check out.
:::

### What production turns on

Starting in Upwind 0.10.0, Better Auth applies its production settings to apps deployed on Cloudflare.

- **A [limit](https://better-auth.com/docs/concepts/rate-limit) on how often one visitor may ask**: 100 requests in 10 seconds, and 3 to sign in, to sign up, or to change a password or an email address. Past it the answer is `429`, with the seconds to wait in `X-Retry-After`. Calls to `auth.api` from your own code are not counted. Visitors are told apart by the address that Cloudflare saw, so none can pass for another.
- **`Secure` cookies**, with names that start with `__Secure-`, unless your base URL is an `http` one.
- **No default key.** Without a signing key, a `basePath` of your own answers `500` too, with an empty body. The log names the variable to set.

Better Auth counts in memory, so each copy of a Function that Cloudflare runs has a count of its own. For a single count, keep it in the database. It needs one more table there, `rateLimit`, made in the same way as [the others](#the-database):

```ts title="auth.ts"
import { defineAuth } from '@stayingupwind/auth';

export const auth = defineAuth({
  rateLimit: { storage: 'database' },
});
```

On Cloudflare, **the first deployment after upgrading from 0.9.0 signs everyone out once** if the session cookie gains the `__Secure-` prefix. Projects that already set an HTTPS base URL through `baseURL` or `BETTER_AUTH_URL` keep the same cookie name. To preserve sessions when upgrading a project that used the old name, disable the prefix and keep `Secure`.

```ts title="auth.ts"
import { defineAuth } from '@stayingupwind/auth';

export const auth = defineAuth({
  advanced: { useSecureCookies: false, defaultCookieAttributes: { secure: true } },
});
```

`upwind preview` runs as production too. It has no visitor's address, so all requests there share one count. Some versions of Safari keep no `Secure` cookie from `http://localhost`: put `BETTER_AUTH_URL=http://localhost:3000`, with the preview's own port, in its `--env-file`, and the cookies are ordinary ones.

The native Node.js server ran as production before, and has no visitor's address either until your proxy names it. See [Behind a reverse proxy](/docs/deploy/node#behind-a-reverse-proxy).

### With `upwind deploy`

List your secrets in `deploy.secrets` and pass the values to `upwind deploy` through the environment or an `--env-file`. Add a new D1 database in `deploy.storage` as shown below, or [bind an existing one](/docs/deploy/cloudflare#stores-you-already-have) in `deploy.bindings`.

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    storage: { UPWIND_D1: 'd1' },
    secrets: ['AUTH_SECRET', 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'],
  },
};
```

A deploy of a project with an auth config and no signing key among its secrets warns before anything is deployed, since only your code knows whether the config names a key itself. `upwind preview` warns the same way. See [Deploy to Cloudflare](/docs/deploy/cloudflare).

## The package

| Import                       | Exports                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@stayingupwind/auth`        | `defineAuth(options?)`; `DEV_PROVIDER_ID` (`'upwind'`); `overrideProviders(replace)` and the `ReplaceProviders` type, the `init` half of a Better Auth plugin that replaces the OAuth providers Better Auth built (what the stand-in is made with); `missingProductionSecret(options)`, the production refusal's message, or `undefined` |
| `@stayingupwind/auth/next`   | `toNextHandler(config)` → `{ GET, POST }`. :badge[Next release]{tone="next"} `PUT`, `PATCH` and `DELETE` too                                                                                                                                                                                                                             |
| `@stayingupwind/auth/client` | `createAuthClient(options?)`; `UPWIND_AUTH_BASE_PATH` (`'/__upwind/auth'`); `DEV_PROVIDER_ID`                                                                                                                                                                                                                                            |

Requirements: `better-auth` 1.7.16 or later, below 2, and `next` `>=16.2.0 <17` as peer dependencies, Node.js 24 or later. Full signatures are in the [auth reference](/docs/reference/auth).

## Troubleshooting

| You see                                                                                                          | Why                                                                                                                             | Fix                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-in requests answer 404                                                                                      | The client calls `/api/auth` (Better Auth's default), or `basePath` was set and nothing mounts it.                              | Use `createAuthClient` from `@stayingupwind/auth/client`; with your own `basePath`, mount it and pass it to the client.                                           |
| Signing in with a provider ends on a 404 under a Next.js `basePath`                                              | Up to 0.11.0, the address the provider sends the browser back to leaves the `basePath` out.                                     | Mount auth yourself, as in [Your own base path](#your-own-base-path). :badge[Next release]{tone="next"} The address has it.                                       |
| Every auth request answers 404 with `trailingSlash: true`                                                        | Up to 0.11.0, Better Auth refuses the path Next.js redirects to, which ends in a slash.                                         | Set `advanced: { skipTrailingSlashes: true }` in `auth.ts`. :badge[Next release]{tone="next"} `defineAuth` sets it.                                               |
| `500` `… exports no Better Auth instance …`                                                                      | `auth.ts` exports the instance under another name.                                                                              | Export it as `auth`, or as the default.                                                                                                                           |
| `… production run with no signing key …`, or `… this run has no key to sign sessions with …`                     | No `AUTH_SECRET` or other key in the deployment.                                                                                | Set one as a secret.                                                                                                                                              |
| ``Route segment config "dynamic" is not compatible with `nextConfig.cacheComponents` ``, for the generated route | Up to 0.9.0, the route sets `dynamic`.                                                                                          | Delete the line `export const dynamic = 'force-dynamic';` from it. From 0.10.0, it is written without that line, and an unedited one is rewritten.                |
| `Module not found: Can't resolve '@stayingupwind/auth/next'` in an app that uses Auth.js                         | Before 0.9.0, Upwind takes every `auth.ts` beside `app` for its own and writes a route for it.                                  | Move that file, to `lib/auth.ts` for example, and delete `app/%5F%5Fupwind`. From 0.9.0, the config of another library is left alone.                             |
| The stand-in page appears when you expected GitHub                                                               | No credentials and no key in this run.                                                                                          | Set the provider's credentials, or a signing key.                                                                                                                 |
| The stand-in page is a `404`, and `upwind dev` logs `upwind: the stand-in sign-in page answers only under …`     | The app was opened through a tunnel, a forwarded port or a proxy, under a name that is not this machine's.                      | Open it at `localhost`, or set real credentials and a signing key.                                                                                                |
| Sign-in answers `429`                                                                                            | Better Auth's limit, which a deployment and `upwind preview` have.                                                              | Wait the seconds `X-Retry-After` says. For tests that sign in often, set `rateLimit: { enabled: false }` where they run.                                          |
| GitHub answers instead of the stand-in, or sign-in fails with `OAuth provider requires clientId`                 | A key or a credential is set somewhere — an `AUTH_SECRET` in `.env`, say.                                                       | Remove it for local work, or register a real OAuth app.                                                                                                           |
| Everyone is signed out after a restart                                                                           | `.upwind/auth/secret` was deleted, or could not be written (`upwind: could not keep a development auth secret in …`).           | Keep `.upwind/` writable.                                                                                                                                         |
| `` `db` found no storage published in this run, … `` from an auth request                                        | Under a plain `next dev`, or no D1 database where it runs.                                                                      | Use `upwind dev`; elsewhere set `database`.                                                                                                                       |
| `Database schema mismatch` … `Missing tables user, session, account, verification`, in development               | Up to 0.11.0, a request to `/__upwind/auth` creates the tables, and a page, or auth at a path of its own, was asked before one. | Without a `basePath` of yours, open `/__upwind/auth/get-session` once, then restart `upwind dev`. :badge[Next release]{tone="next"} The first query creates them. |
| `Database schema mismatch` … `Missing tables`, or `no such table: user`, when deployed                           | The deployed database was never migrated.                                                                                       | Create the tables, as above.                                                                                                                                      |
| `[BetterAuthError]: You are using the default secret …` printed by `upwind build`, which still succeeds          | Up to 0.11.0, `next build` evaluates the route in production mode with no signing key in its environment.                       | Nothing to fix for the build; the deployment needs `AUTH_SECRET` all the same. :badge[Next release]{tone="next"} The build does not print it.                     |
| `[Better Auth]: … Base URL is not set …` on every auth request                                                   | Better Auth's own warning: with no `baseURL`, it takes the origin from each request.                                            | Harmless locally. For a deployment, set `baseURL` or `BETTER_AUTH_URL` as Better Auth documents.                                                                  |

## Related

::::cards
:::card{title="Database (D1)" href="/docs/storage/database"}
The database auth stores in, and how to create tables in a deployed one.
:::

:::card{title="Auth reference" href="/docs/reference/auth"}
Every export of `@stayingupwind/auth`, with signatures.
:::

:::card{title="Environment variables" href="/docs/develop/environment-variables"}
`AUTH_SECRET`, `UPWIND_AUTH_SECRET` and when each is read.
:::

:::card{title="Deploy to Cloudflare" href="/docs/deploy/cloudflare"}
`deploy.secrets`, `deploy.storage` and the auth warning.
:::
::::
