# OpenNext: minimal reproductions

Small applications for the largest groups of failures of `@opennextjs/cloudflare` 1.21.2 in the
deployment tests, with Next.js 16.5.3, wrangler 4.177.0 and Node.js 24.24.0. They follow OpenNext's
own templates (compatibility date 2026-11-10, R2 incremental cache) and use nothing of Upwind's
harness.

```sh
cp -r <application> /tmp/app && cp check.mjs /tmp/app && cd /tmp/app
npm install
npm run preview                       # opennextjs-cloudflare build, then preview on port 8787
node check.mjs <application>          # in a second terminal

npx next build && npx next start -p 3000   # the reference
node check.mjs <application> http://127.0.0.1:3000
```

For webpack, make `build` in `package.json` `next build --webpack`.

| Application                 | Observed with OpenNext                                                                              | With one change                                                               | Cases of the group |
| --------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | -----------------: |
| `edge-route`                | `/api/edge` answers 500, the page beside it 200. OpenNext documents the Edge runtime as unsupported | webpack: the build stops, nothing is served                                   |                544 |
| `cache-components-blocking` | A path that is not of the build answers 500, "your Worker's code had hung"                          | The harness's Durable Object queue and tag cache: the same                    |                143 |
| `cache-components-minimal`  | `/` is served without its dynamic part; the other requests pass                                     | `experimental: { maxPostponedStateSize: '25mb' }`: every request passes       |                 46 |
| `pages-router`              | `fallback: true` answers 500 on a first visit                                                       | webpack: the same                                                             |                 27 |
|                             | `renderToString` of `react-dom/server` is missing: 500                                              | `cloudflare: { useWorkerdCondition: false }` in `open-next.config.ts`: passes |                 17 |
|                             | `has` of a middleware matcher is ignored                                                            | webpack: the same                                                             |                 11 |
| `i18n-locale-false`         | A `locale: false` redirect is not found for the default locale: 404                                 |                                                                               |                 12 |
| `custom-error`              | The build stops on files of the development server                                                  | webpack: builds and passes                                                    |                 10 |

`next start` was run for `cache-components-blocking`, `cache-components-minimal`, `pages-router` and
`i18n-locale-false`, and passes every request.

`task-order/worker.mjs` is a Worker, not an application. It shows what the hang comes from: Next.js runs
React's immediates once the microtasks of a task are done, by a `process.nextTick` queued from a microtask.
Node.js 24.24.0 does run it last; workerd 1.20261217.1 runs it between them, and its timers have no
`_idleStart`, which Next.js needs as well.

```
node     {"idleStart":true,"order":"microtask 1 of 10 > microtask 10 of 10 > captured immediates"}
workerd  {"idleStart":false,"order":"microtask 1 of 10 > captured immediates > microtask 10 of 10"}
```

```sh
node -e "import('./task-order/worker.mjs').then(async (m) => console.log(JSON.stringify(await m.answer())))"
npx wrangler dev task-order/worker.mjs --compatibility-date 2026-12-01    # then GET /
```

The second line above came from `workerd serve` of that release directly; the `wrangler dev` command is
the short way and was not run.

`cache-components/` belongs to the Cache Components benchmark and is described in its script.
