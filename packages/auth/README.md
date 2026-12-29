# @stayingupwind/auth

[Better Auth](https://better-auth.com) for your Next.js app on [Upwind](https://upwind.surf), with nothing
to configure.

```ts
// auth.ts, beside your app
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

```bash
upwind dev
```

That is a working sign-in. No client id, no client secret, no `AUTH_SECRET`, no database, and no
route to mount — press your sign-in button and you are signed in.
[Sign-in, from the first page to production](https://upwind.surf/docs/storage/auth)

## What it fills in

Four decisions, each made only if you have not made it yourself.

|                         | Default                                                     | Yours instead                                                                 |
| ----------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------- |
| **Where it is served**  | `/__upwind/auth`, and the route is written for you          | `basePath` on both halves, and mount it yourself ([below](#the-route))        |
| **What it signs with**  | a key kept in `.upwind/`, regenerated only if you delete it | `AUTH_SECRET`, or `secret` / `secrets`                                        |
| **What it stores in**   | the one D1 database your deployment published               | set `database`                                                                |
| **Who signs people in** | upwind, until real credentials exist                        | `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`, or `clientId` / `clientSecret` |

Everything else is Better Auth exactly as its documentation describes it. Options go through
untouched, plugins keep their types, and `auth.api` is inferred from what _you_ declared.

## The provider upwind plays

On a loopback-bound `upwind dev` server with no OAuth credentials and no `AUTH_SECRET` anywhere, `signIn.social({ provider: 'github' })`
does not reach GitHub. It reaches a page upwind serves:

`upwind dev` binds to `127.0.0.1` by default. An explicit non-loopback or wildcard `--hostname`
disables this identity issuer, including for local visitors; configure a real provider and signing
key for remote development. A server started outside `upwind dev` does not enable the issuer.

A tunnel or a forwarded port brings visitors from elsewhere to a loopback address too, so the page
also asks what each request is for. It answers one for `localhost`, a name under it, a loopback
address or the `--hostname` you gave, in `Host` and in any `X-Forwarded-Host`. Any other is a `404`,
with the name in the log of `upwind dev`.

> **upwind is standing in for GitHub**
> This is not GitHub. Nothing here reaches it, and no account of yours is involved.
>
> Sign in as `[ dev@localhost ]`

Type any address, press Continue, and you have a session as that user. Type another and you have a
second account to test with.

**It keeps the name you declared.** The stand-in _is_ the provider called `github`, so your
application calls `signIn.social({ provider: 'github' })` here and in production, and not a line of
it changes when the credentials arrive.

**Nothing leaves the machine.** The authorization step is a local page; the token exchange and the
userinfo call are function calls, not requests. There is no provider to register with, no callback
URL to whitelist, and no network to be on.

**It cannot appear in production.** It is not added to a production build at all, and refuses again
if it somehow is.

It goes away on its own, and it is deliberately easy to make it go away. Any one of these is enough:

- a signing key — `secret` or `secrets` in the config, or `AUTH_SECRET`, `BETTER_AUTH_SECRET` or
  `BETTER_AUTH_SECRETS` in the environment;
- a `clientId`, `clientSecret` or `clientKey` on a provider you declared, or a provider declared as
  a function;
- `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` or `GITHUB_CLIENT_KEY` in the environment — that is,
  `<PROVIDER>_` and one of the three, for a provider you declared.

A signing key counts because it is what sessions outlive a restart by: a project that has named one
has decided how it wants authentication to work, and replacing its provider after that would be
upwind deciding it knew better.

The variables named after a provider are also where one declared as `github: {}` gets its credentials,
here and in a deployment. A provider that names any credential of its own is left as you wrote it.

Declared no providers at all? Then it answers to `upwind`:

```ts
import { createAuthClient, DEV_PROVIDER_ID } from '@stayingupwind/auth/client';

const authClient = createAuthClient();
await authClient.signIn.social({ provider: DEV_PROVIDER_ID });
```

## The signing key

**A deployment needs one of yours.** Set `AUTH_SECRET` in its environment to a long random value, such
as `openssl rand -base64 32` prints. The key upwind keeps in `.upwind/` is this machine's own and is
never read in production.

**Without one, nothing is signed and nothing is read.** Whatever asks for a session fails with an
error that names the variable to set: the route, a handler you mounted yourself, and `auth.api` in a
page, a Server Action or a proxy. An empty value counts as no key, and so does the default key in
Better Auth's source. It fails when it is first asked, so `next build` needs no key, and neither does
Better Auth's CLI.

Your own tests need none: a run with `NODE_ENV=test` signs with a random key of its own.

## In production

**Since 0.10.0.** On Cloudflare, the Function sets `NODE_ENV` before Better Auth reads it. This
enables Better Auth's production defaults for rate limits, `Secure` cookies and signing keys.
See [what changes from 0.9.0](https://upwind.surf/docs/storage/auth#what-production-turns-on)
before upgrading.

The limit goes by the visitor's address in `x-forwarded-for`, which upwind writes itself and no
request can claim. On the Node.js server behind a proxy there is no such address, and all visitors
share one count until you name the header your proxy writes in `advanced.ipAddress.ipAddressHeaders`.

It counts in memory, so each copy of a Function has a count of its own. For a single one, keep it in
the database, which needs a `rateLimit` table beside the others:

```ts
export const auth = defineAuth({ rateLimit: { storage: 'database' } });
```

## The route

`upwind dev` and `upwind build` write one file into your app:

```
app/%5F%5Fupwind/auth/[...all]/route.ts
```

The route passes `auth.ts` to `@stayingupwind/auth/next`, and answers every method Better Auth's
plugins use. You can commit or edit it. If you delete `auth.ts`, Upwind removes the route on the next
run only if you left the route unchanged.
(The `%5F` is Next.js's own escape — a folder whose name starts with `_` is private and would not be
routable.)

With `trailingSlash: true` in `next.config`, every path it serves ends in a slash, and it answers there
too.

On 0.10.0, rename `auth.mts` to `auth.ts` if Next.js cannot resolve `../../../../auth` or
TypeScript reports `TS2307`.

**Next release.** Upwind imports `../../../../auth.mts` explicitly for `auth.mts`, with a
single `@ts-ignore` for projects without `allowImportingTsExtensions`. Renaming the config
to or from `auth.mts` updates an unedited generated route. If you edited it, update the
import yourself.

With `cacheComponents: true` on 0.9.0, remove `export const dynamic = 'force-dynamic';` from
the generated route before building. Since 0.10.0, Upwind omits that line and replaces
an unedited route from 0.9.0.

If you choose a `basePath` other than `/__upwind/auth`, the generated route answers `404`.
Mount the handler yourself and set the same path on the client.

```ts
// auth.ts
import { defineAuth } from '@stayingupwind/auth';

export const auth = defineAuth({ basePath: '/api/auth' });
```

```ts
// app/api/auth/[...all]/route.ts
import { toNextJsHandler } from 'better-auth/next-js';

import { auth } from '../../../../auth';

export const { GET, POST, PUT, PATCH, DELETE } = toNextJsHandler(auth);
```

```ts
// auth-client.ts — the same path, or the browser calls one place and the server answers another
import { createAuthClient } from '@stayingupwind/auth/client';

export const authClient = createAuthClient({ basePath: '/api/auth' });
```

**If your app has a Next.js `basePath`**, say `/docs`, there is nothing to set: auth is served at
`/docs/__upwind/auth`, the client asks there, and a provider sends the browser back there. To mount it
yourself, name the whole path on both halves, `basePath: '/docs/api/auth'`, and leave the route file in
`app/api/auth/`.

## The client

```ts
import { createAuthClient } from '@stayingupwind/auth/client';

export const authClient = createAuthClient();
```

The only thing this adds to `better-auth/react` is the base path — the server is not at `/api/auth`,
and a client left on that default asks a path nothing serves. If you would rather import Better
Auth's client directly, take the constant instead, with your Next.js `basePath` in front of it if you
have one:

```ts
import { UPWIND_AUTH_BASE_PATH } from '@stayingupwind/auth/client';
import { createAuthClient } from 'better-auth/react';

export const authClient = createAuthClient({ basePath: UPWIND_AUTH_BASE_PATH });
```

## The database, and its tables

The default is `@stayingupwind/sdk`'s rule: whichever D1 database your deployment published, as long
as it published exactly one. `upwind dev` and `upwind build` give a project one without being asked,
so there is nothing to create locally.

**Its tables are created for you in development, and only there, and only in that database.** The first
query waits for them, whether it comes from the route, from a handler you mounted yourself or from
`auth.api` in a page. A database you configured yourself is yours to migrate — upwind has no standing
to run DDL against something a team may share — and a deployed Function never migrates anything: that
belongs to whatever deploys it. Use Better Auth's own CLI for both.

## What it costs

The auth route is an ordinary Next.js route handler, so it is evaluated by the first request that
reaches `/__upwind/auth` and by no other. A request that never touches authentication never
evaluates Better Auth.

The Function's script does grow: Better Auth 1.7.32 and its dependencies add 1.1 MB to the app
Function of a new app. That is download and parse, not evaluation.

## Requirements

Next.js 16.2 or later, App Router, and `better-auth` 1.7.16 or later installed in your project — it
is a peer dependency, so you keep one copy and upwind uses yours. The 1.7 releases before it have
[known vulnerabilities](https://better-auth.com/blog/security-release-2026-11-03).

## Licence

MIT or Apache-2.0, at your option.
