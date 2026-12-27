# Workloads: applications to develop, and agents to develop them

Two things, for finding out what several development servers cost and how they feel:

1. **A generator** of Next.js applications of 8, 80, 350 and 749 routes, made to be _developed_: what
   it writes compiles, renders, type-checks, and can be edited in 18 ways whose effect a page shows.
2. **A harness** that gives each of several agents a Git worktree, a development server and a browser
   page, has them edit by script, and measures from the save to the frame that shows it, with the
   memory and CPU of everything involved.

It drives a local `next dev` or whatever opens a remote one on a local port. No AI model is called,
nothing is deployed, and nothing here is part of a release of Upwind.
[`RESULTS.md`](RESULTS.md) has what was measured with it, and on what.

## Run it

Node.js 24.10 or later, pnpm 12, Git, and Chromium. Linux gives every number; macOS gives resident
memory in place of proportional, and no share of the machine that was busy.

```sh
cd experiments/remote/workloads
pnpm install
pnpm exec playwright-core install chromium      # or set CHROMIUM_PATH to a Chromium or Chrome

# An application, installed and committed to a Git repository of its own, outside this one.
node src/generate.ts ~/workloads/medium --size medium

# Five worktrees, whose agents all save at once.
node src/run.ts --app ~/workloads/medium --out ~/results/five --scenario simultaneous --worktrees 5

# Tables of one run or of several, and a `summary.json` beside each.
node src/report.ts ~/results/five

# Everything RESULTS.md reports, one run at a time. It goes on where it was interrupted.
node src/matrix.ts configs/local.json --apps ~/workloads --out ~/results/local
```

## Against a remote server

`--server-command` replaces `next dev`. It is run by the shell in each agent's worktree, with `{dir}`,
`{port}` and `{id}` filled in, and has to serve that worktree at `http://localhost:{port}` until it is
sent `SIGTERM`. Everything else is as it is locally: files are saved on this machine, and the browser
is on this machine.

```sh
node src/run.ts --app ~/workloads/medium --out ~/results/remote-five --label tokyo-e2-standard-8 \
  --scenario simultaneous --worktrees 5 \
  --server-command '<remote-cli> dev {dir} --port {port}'
```

What `servers` means in the results is then what that command takes of _this_ machine. For what the
other one spends, run the sampler there, for as long as the run takes:

```sh
ssh <host> node resources.ts --match 'next-server|next dev' > remote-resources.jsonl
```

`resources.ts` needs no other file. A server for a `new-agent` run is told by `WORKLOAD_SEED_CACHE=1`
in its environment to seed its cache: pass that on.

## The applications

| Size     | Routes                               | Client components and server modules shared by routes | Source  | Packages beside Next.js                                                      |
| -------- | ------------------------------------ | ---------------------------------------------------- | ------- | ---------------------------------------------------------------------------- |
| `small`  | 6 pages, 2 handlers                  | 10 and 8                                             | 0.2 MiB | none                                                                         |
| `medium` | 62 pages, 18 handlers                | 60 and 60                                            | 2.2 MiB | `zod`, `date-fns`, `lucide-react`                                            |
| `large`  | 270 pages, 80 handlers               | 200 and 250                                          | 13 MiB  | those, `recharts`, `drizzle-orm`, `ai`, `@ai-sdk/openai`                     |
| `xlarge` | 517 pages, 190 handlers, 42 workflow | 450 and 700                                          | 27 MiB  | those, `@aws-sdk/client-s3`, `stripe`, `openai`, `googleapis`, `workflow` |

All use the App Router, TypeScript and Tailwind CSS. Pages are divided among areas, each with a layout
of its own; two of five take a parameter. Each has client components and server modules of its own,
others from pools that import one another in four layers, a CSS module and a Server Action. A quarter
import components through one barrel file. `large` and `xlarge` turn Cache Components on. In
`xlarge`, 42 workflows of 74 step files run on the Workflow SDK.

`xlarge` has the number of routes and of workflow files reported by a developer whose application
does not fit his machines. **It is not his application**, and says nothing of what else is in it.

[`benchmarks/large-app`](https://github.com/arkorlab/upwind/pull/907), which this started from, writes
applications that are large when _built_. Its routes hold as much code as is asked for and no more
connection than that needs, and nothing in them is meant to be edited, so it is not reused here
beyond how it draws its random numbers.

## The edits

They are data, in the application's `workload.json`: which file, what to put where, and what then
shows. Each writes a revision that names its agent (`w3-r17`), so a page can only show the edit by
showing that very revision, and one agent's revision in another's page is seen as such.

| Kind                                           | What Next.js is expected to do                |
| ---------------------------------------------- | --------------------------------------------- |
| `css`, `css-global`, `tailwind`                | Replaces styles                               |
| `client-text`, `client-logic`, `new-import`    | Fast Refresh, which keeps the component state |
| `server-text`, `server-data`                   | Renders the page again on the server          |
| `layout`, `shared-util`                        | The same, for files that many routes import   |
| `server-action`, `route-handler`               | Nothing on the page: it is asked again        |
| `add-route`, `remove-route`                    | Answers a new path, or stops doing so         |
| `syntax-error`, `syntax-fix`                   | Opens the error overlay, and closes it        |
| `config`                                       | Restarts the server, which reloads the page   |
| `multi-file`                                   | One refresh for four files saved together     |

Another application can be measured by writing a `workload.json` for it and passing it as
`--workload`: [`configs/web-site.json`](configs/web-site.json) is that for this repository's own site.
Only `bursts` needs a generated application, whose files its script knows.

## The scenarios

| `--scenario`   | What happens                                                                                       |
| -------------- | -------------------------------------------------------------------------------------------------- |
| `edits`        | One agent makes each of `--kinds` `--edits` times, and saves one file five times in a row          |
| `idle`         | Every server runs, and one agent edits                                                             |
| `simultaneous` | Every agent edits a route of its own at the same moment                                            |
| `bursts`       | Every agent works through turns that write, import, move and remove modules, some broken half way |
| `mixed`        | Agents edit alone, and then while other worktrees run `--background` commands over and over        |
| `new-agent`    | Worktrees join while another is edited: with a cold cache, and with one Next.js seeds              |
| `sustained`    | Edits, new pages and pauses for `--minutes`                                                        |
| `isolation`    | Every agent edits the same paths, and every response and message is read for another's revisions    |
| `sweep`        | One server compiles `--routes` pages, one after another                                            |
| `suspension`   | A server is stopped with its page open, and started again                                          |

| Option                                    | Default                                                       |                                                                                               |
| ----------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `--worktrees`, `--edits`                  | 1, 10                                                         | How many agents, and how many times each kind                                                 |
| `--kinds`                                 | `css,client-text,client-logic,server-text,server-data`        |                                                                                               |
| `--background`                            | `build,typecheck,test`                                        | Also `browse`, which loads 20 pages in turn                                                   |
| `--pause-ms`, `--timeout-ms`              | 250, 30000                                                    | Between edits, and before one has failed                                                      |
| `--save-mode`                             | `in-place`                                                    | `atomic` writes beside the file and renames                                                   |
| `--memory-limit-mib`                      |                                                               | Puts the servers in a memory cgroup, for a smaller machine's worth. Linux, as root            |
| `--min-available-mib`                     | 1024                                                          | Ends the run before the machine is out of memory                                              |
| `--base-port`, `--seed`, `--sample-ms`    | 4100, 1, 1000                                                 |                                                                                               |
| `--label`                                 | `local`                                                       | What the results call the machine                                                             |
| `--keep-worktrees`                        |                                                               | They are in `<app>-worktrees`, and removed otherwise                                          |

## How it is measured

- **From the save to the frame that shows it.** The clock starts just before the file is written. The
  page looks at itself in every animation frame, and answers from a message posted in the frame after
  the first that had the revision: once that one was drawn. At 60 frames a second, up to 17 ms of a
  latency are waiting for a frame, and up to 17 more are this confirmation. Headless Chromium draws
  without a display, so what a display adds is in no number.
- **One clock.** The page and the harness read the same monotonic clock. What is left between their
  origins is recorded for each page (`clockOffsetMs`, a fraction of a millisecond here).
  `observedMs`, when the harness heard of it, is an upper bound with no page's clock in it.
- **A failure is a result.** An edit not seen in time is counted and is in no latency. So are full
  reloads, client state that was lost, and whatever was shown between.
- **A limit is a result too.** A run that ends because a server died, or the machine was nearly out of
  memory, says so, and keeps what it had measured.
- **Memory is proportional** (PSS) where the system tells: pages that processes share are counted
  once. The browser and the harness are counted apart from the servers.
- **p95 needs 20 samples and p99 needs 100.** With fewer there is a dash.

Each run writes `run.json`, `edits.jsonl`, `resources.jsonl` and `events.jsonl`. None has a path or a
name of the machine in it.

## Test it

```sh
pnpm test && pnpm typecheck
```
