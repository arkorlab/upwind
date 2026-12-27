# Native Node fixture

The native-runtime CI packs the public packages, installs a copy of this application, builds it
with `upwind build --target=node`, and moves only `.arkor/node` to a separate directory. It starts
that copy with plain Node and also checks the installed `upwind start` command.

The probes cover App and Pages routing, proxy headers on a page and public file, RSC, a form Server
Action, Server Actions that redirect — answered with the page they redirect to as the host the client
asked, with nothing of theirs sent to another origin — a traced data file, `child_process`, sharp's
native addon, `/_next/image` resized by the `sharp` the artifact carries, and the `PORT` the application
reads, which names the port the server bound although it was started with `0`. External rewrites check POST
and PUT uploads, decoded gzip responses, multiple cookies, and an origin that is no longer asked once
the client has left. A small HTTP control server holds PPR's dynamic boundary until the shell was
received; this checks ordering without a latency benchmark. Other controlled values exercise ISR and
`use cache` invalidation and persistence across server restarts. A `HEAD` of a streaming route handler
that exports only `GET` must have the body made for it cancelled. An `after()` callback is released
during SIGTERM to verify graceful shutdown.
