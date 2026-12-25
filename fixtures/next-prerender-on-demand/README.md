# `next-prerender-on-demand`

A page and two Route Handlers with Cache Components on, each with one parameter prerendered by
`next build` and every other prerendered by the request that first asks for it. That prerender runs in
the Function, not in Node.js: `tools/next-matrix` starts the built Function in Miniflare and asks for
parameters the build never saw, two of each, and for the page `/page/[id]` itself.

Next.js runs such a prerender as a sequence of tasks, and aborts whatever is unfinished when the next
one comes. It counts on the order Node.js runs timers, immediates and `nextTick` in, which workerd does
not share, and the `task-timers`, `fast-immediates` and `hanging-input-abort` patches are what keeps it.
Where they do not, the build still succeeds and the first request for a new parameter is answered 500.

| File                           | What it is for                                                                                |
| ------------------------------ | --------------------------------------------------------------------------------------------- |
| `app/page/[id]/page.js`        | a page that gives its parameter to a `"use cache"` function                                   |
| `app/api/cached/[id]/route.js` | a Route Handler that is done in its prerender's first task, before its body's deadline passes |
| `app/api/turns/[id]/route.js`  | a Route Handler that waits on `setImmediate` first, as a parser or a stream might             |
| `next.config.mjs`              | `cacheComponents`                                                                             |
