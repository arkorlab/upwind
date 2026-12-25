# `fixtures/next-workflow-run`

A workflow of the Workflow SDK (`workflow`, 5.x), run from its start to its end in workerd: a step,
a sleep of one second, a hook that waits for an answer from outside, and a step that uses it.

What it is here to show is the engine. The SDK replays a workflow on QuickJS, a JavaScript
interpreter compiled to WebAssembly, and workerd compiles none at run time, so the adapter ships
each module of it compiled and the `workflow-quickjs-wasm` patch gives the engine those. Where a
release of the SDK keeps the modules is its own business: before 5.12 they are base64 in a chunk of
the flow route's, which is what `fixtures/next-workflow` has, and from 5.12 on that chunk names the
files of `quickjs-wasi` they are read from. A build whose Function has no engine looks like any
other, and only a run fails.

`tools/next-matrix` builds it with the adapter given `world.mjs`, and starts the app Function and
the workflow Function in Miniflare. The runs are kept, and their messages queued, by
`@workflow/world-local`, the World the SDK gives a project to develop with. It keeps them in files,
so it runs beside the Functions rather than in one: `world.mjs` asks it for everything, through a
binding the runner answers, and the runner takes what its queue delivers to the workflow Function.
The run is started with `POST /api/start`, resumed with `POST /api/approve` once its hook is there,
and has to have completed with `HELLO UPWIND, the matrix` when `GET /api/runs/<id>` is asked. A
delivery that is answered with an error fails the check with what it was answered, rather than
being tried again for longer than a check should wait.

| File                         | What it is for                                                              |
| ---------------------------- | --------------------------------------------------------------------------- |
| `workflows/greet.js`         | the workflow and its steps                                                  |
| `app/api/start/route.js`     | starts a run, and answers its id                                            |
| `app/api/approve/route.js`   | resumes the run through its hook, with the JSON it is sent                  |
| `app/api/runs/[id]/route.js` | the state of a run, and what it returned                                    |
| `world.mjs`                  | the World the adapter registers: every call is a request to the runner's    |
| `wire.mjs`                   | how a call and its answer are written, for `world.mjs` and the runner alike |
| `adapter.mjs`                | the built adapter, given that World                                         |

The `next` version in `package.json` is not a declaration of anything: `tools/next-matrix`
overwrites it for every build it runs. `workflow` is pinned to the newest release the adapter is
known to run, which is also the one a build is told to install when the adapter does not know its
engine (`NEWEST_PROVEN_SDK` in `packages/adapter/src/workflow.ts`). The matrix builds the fixture
with npm's `latest` as well (`next-workflow-run-latest`).
