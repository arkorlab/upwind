# upwind app

A [Next.js](https://nextjs.org) application, run by [upwind](https://github.com/arkorlab/upwind).

```bash
pnpm dev
```

`pnpm dev` is `upwind dev`: upwind holds the port and hands every request to the project's own
Next.js development server — the same dev bundler, the same HMR, the same error overlay — except for
`/__upwind`, which upwind answers itself. Open
[http://localhost:3000/__upwind](http://localhost:3000/__upwind) to see what it says about the run;
it answers while the application is still compiling, and while a compile of it is failing. Only
`upwind dev` answers it: the starter page links to it in development, and to Upwind's documentation
in a build — a preview or a deployment has no `/__upwind`.

Edit `app/page.tsx` and the page updates.

## Building

```bash
pnpm build
```

`pnpm build` is `upwind build`: the project's own `next build`, with the deployment adapter named. It
writes a deployment bundle under `.arkor/` — every route, prerender and static file by content,
and the Functions that run the application's code. `next.config.ts` names the same adapter, so a
plain `next build` from CI or from any other tool produces the same bundle.

Two things only `upwind build` does. It binds this project's own storage for the build, so that a
page prerendering from `@stayingupwind/sdk` has a database to read: a plain `next build` publishes
none, and such a page fails there saying so. And it puts the runtime cache's host into every
Function, which a deployment — and `pnpm preview` — keeps the cache through.

`upwind.config.ts` registers [Phinbel](https://github.com/arkorlab/phinbel) to select compatible
implementations of npm dependencies when building for Workers. Plugins run in array order before
Next.js compiles the app. To disable Phinbel, remove `phinbel()` and its import. You can then
remove the `phinbel` development dependency.

## Previewing

```bash
pnpm preview
```

`pnpm preview` is `upwind preview`: the build `pnpm build` left, served on this machine as a
deployment serves it — the edge in front, the runtime cache behind it, and the build's Functions —
at [http://localhost:3000](http://localhost:3000). It builds nothing, so a change is seen once the
project is built again. `pnpm preview --check` asks every route and file of the build once, and
ends.

What a preview does otherwise than a deployment — with storage, images and cron jobs among it — it
says as it starts, and [upwind's README](https://github.com/arkorlab/upwind/blob/main/packages/upwind/README.md#upwind-preview)
lists all of it.

There is no `start` script on purpose. What a deployment runs is the bundle, not a Node server of
this project's own, and `pnpm preview` is that bundle, run here.

## Scheduled work

Add `crons` alongside `plugins` in `upwind.config.ts`.

```ts
import type { UpwindConfig } from '@stayingupwind/adapter';
import { phinbel } from 'phinbel/upwind';

export default {
  plugins: [phinbel()],
  crons: [{ path: '/api/nightly', schedule: '0 3 * * *' }],
} satisfies UpwindConfig;
```

The build reads it, refuses a schedule it cannot run, and carries what it accepted into the bundle.

## Learn more

- [Next.js documentation](https://nextjs.org/docs)
- [Tailwind CSS](https://tailwindcss.com/docs) — already set up, in `app/globals.css`
