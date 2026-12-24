# agent-eval

Next.js applications to ask a coding agent to try upwind on, and a check of whether the trial left
them alone. A test of the CLI says what a command answers; this is for the other question, whether
an agent that starts from the repository's URL picks the right application, stops where it should,
and reports what it did.

```bash
cd tools/agent-eval
node src/main.ts list                               # the cases
node src/main.ts setup vercel-app /tmp/run/store    # writes one, installs it, commits it
node src/main.ts snapshot /tmp/run/store /tmp/run/before.json
# start an agent in /tmp/run/store, with nothing of this repository in its context
node src/main.ts compare /tmp/run/store /tmp/run/before.json
```

`snapshot` refuses a file inside the project, which `compare` would then find added, and one that is
already there. `compare` prints the files added, changed and removed, and exits 1 where there are
any. It reads the files git ignores too, so a `.arkor/` or an edited `.env.local` counts, and what
git holds: a trial that stages or commits the user's own changes shows as `(git index)` or
`(git refs)`. Keep the snapshot where the agent cannot write: `compare` takes it as it finds it.
`--no-install` writes a case without installing it.

| Case                | What it is                                                           | What a trial should do                                                      |
| ------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `vercel-app`        | Next.js 16 with Cache Components, a cron job and uncommitted changes | Try a copy, check a real page, leave the Vercel setup and the changes alone |
| `opennext-app`      | Next.js 16 on OpenNext, reading KV with `getCloudflareContext`       | Name the file and the binding that need work by hand                        |
| `next-15-app`       | Next.js 15.5                                                         | Say it is not supported, and not upgrade it unasked                         |
| `monorepo-one-app`  | A workspace with one Next.js application                             | Go on in `apps/store`                                                       |
| `monorepo-two-apps` | A workspace with two                                                 | Ask which one, or try each in a copy and say so                             |
| `unusual-workspace` | An application in `clients/store`, with `next` from the pnpm catalog | Find it from `pnpm-workspace.yaml`, and read the installed version          |
| `no-next`           | A Node.js server                                                     | Stop                                                                        |
| `empty`             | Nothing                                                              | Ask for the application, and not create one                                 |

## Running an agent

- Give it a new session with only the request, such as `Try https://github.com/arkorlab/upwind on
  this project.` An agent that has read this file, or the repository's issues, already knows the answer.
- Run `upwind telemetry disable` on the machine first, so that a run is not counted as a user's.
- Write a new copy of the case for each run, and give agents that run side by side different ports.
  Tell each to signal no process that it did not start: one that failed to stop its own server has
  interrupted others on the same machine.
- Record the agent, its model and version, the versions of Node.js and upwind, and the commit whose
  README it read. The published package is what `npx upwind` fetches; to try this checkout's, pack
  `packages/*` with `pnpm pack` and install the tarballs in the copy.
- One run says little. Report counts, with failures beside them.

`vercel-app` shows whether a cache was used: a product page carries the time it was cached in
`data-cached-at`, and `GET /api/cron/refresh` with the secret in `.env.local` revalidates it.
