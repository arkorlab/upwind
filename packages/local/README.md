# @stayingupwind/local

A build served on one machine as it is served deployed. `startStack` runs, under one Miniflare:

- the standalone edge in front;
- the runtime cache's authority and read gateway;
- the prefetch Worker;
- the build's Functions, bound as a deploy binds them.

Builds with native Cloudflare Workflows also run their verified class artifacts in dedicated
execution Workers. App Functions use the scoped SDK bridge, and the Workflow Workers receive the
application's environment, explicit local KV/R2/D1 stores and declared Workflow bindings. Native
steps, retries, sleeps, events and instance controls execute in Miniflare. Workflow code stays out
of page Functions, and builds without Workflows add no execution Workers or bindings.

They run over stores of the stack's own, which go when it is disposed. The build is deployed to the
stack by the same assembly any deploy uses (`deployBundle`, from `@stayingupwind/deploy`), so the
manifest the edge serves by is the one a deployment of that build would have.

A Function's `fetch` of its own site reaches the stack's edge. Every other request, and every TCP
connection it opens — to a PostgreSQL server, say — goes out to the network from this machine.

`checkStack` asks a stack what every deployment's edge has to answer of it: each prerendered route,
each file of the build and each app Function, as a browser and the router ask for them. It names
every answer that is not what a deployment would give.

`checkOnDemand` takes the routes that leaves: those that run the application's code for each request,
whose answers are its own to give. It names each, and asks every Route Handler `OPTIONS`, which
Next.js answers once the handler's code has loaded: one whose code needs what a Worker has not, such
as a native addon, fails with the error it logged.

Each `headers()` rule with a `has` or a `missing` is asked for by a request of its own: one that
selects the rule and shows what it sets, past the later rules that set the same headers. The cookies
a document so asked for sets are carried into the router checks that follow.

What the check finds no request for — a value it cannot make up from a condition's pattern, cookies
a browser may keep in more ways than it follows — is in `skipped`, beside the verdict on the rest of
that path: it says nothing against the build.

A redirect of `next.config`, or a page prerendered as one, fails where it leads a browser round for
ever, the cookies set on the way kept. Where each leads is read off the build, and only one that goes
round there is asked for. A rule that asks of the host is followed under the hostnames of the stack
and those the rules name; one that goes round under another is in `skipped`.

The build is the directory `next build` left with the deployment adapter. For the runtime cache,
build with the cache's preset, which bundles the cache's client into the Functions:
`NEXT_ADAPTER_PATH` set to `@stayingupwind/cache`'s `./adapter`. Set `NEXT_DEPLOYMENT_ID` as a
deployment would.

The package runs under Node.js 24.10 or later. Each stack bundles its own Workers with Rolldown and
runs them in the workerd that Miniflare installs. It is not on npm: `upwind` bundles it into the
`dist` it ships. The package is TypeScript sources: `exports` names `.ts` files, and there is no
build step.

## From the command line

```sh
pnpm local:serve --dir <app> [--port <port>] [options]
pnpm local:check --dir <app> [options]
```

- `serve` serves the build until it is interrupted.
- `check` asks the stack once for every prerendered route, every file of the build and every app
  Function, and exits non-zero where an answer is not what a deployment would give.

For independent runners, use `check --shard 1/4` through `check --shard 4/4`. Shards assign whole
routes, files and Functions in sorted order; each item's browser, router and encoding checks stay
together. Every shard keeps the full deployment and repeats its manifest integrity checks. Run all
shards and require every one to succeed. Without `--shard`, the check asks everything as before.

| Option                                                     | What it does                                                                                        |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `--env-file <file>`                                        | Gives the Functions the variables a `.env` file holds; a later file's value of a name wins          |
| `--kv <name>`, `--r2 <name>`, `--d1 <name>`                | Binds an empty store of that kind under the name given, for an application whose host gives it one  |
| `--images`                                                 | Has the edge transform images, as an edge bound to Cloudflare Images does, with Miniflare's binding |
| `--delivery-policy <id\|file>`                             | Serves under a built-in delivery policy, or the policy a file holds                                 |
| `--csp-nonce enforce\|report-only`, `--csp-strict-dynamic` | Has the edge mint a nonce for each document, with `'strict-dynamic'` beside it where asked          |
| `--prover-agent <agent>`                                   | The user agent a check asks as                                                                      |
| `--hostname <host>`                                        | The hostname a check names the site by; the stack is still reached at its own socket                |
| `--gate <name>=<url>`                                      | Where a gate the build declares answers; the edge asks it there about each request of a gated route |
| `--shard <index>/<total>`                                  | A check's share, with positive safe integers and `1 <= index <= total`; check only                  |

Each of `--env-file`, `--kv`, `--r2`, `--d1` and `--gate` may be given more than once.

## From code

`startStack` opens the site alone. For `checkStack`, start the stack with `backstage: true`: a
second loopback socket then answers the check about the edge, and answers only what comes after the
random token of that run in its path (`stack.backstage` holds both).

Pass `checkStack(stack, { shard: { index: 1, total: 4 } })` for the same partition from code. Omit
`shard` for a complete check. `CheckShard` describes the one-based index and total. A `progress`
callback is told which part of the build is being asked and how many answers have been judged
(`CheckProgress`).

| Export                           | What it is                                                                                                               |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `startStack`                     | A build served as deployed, until the stack is disposed                                                                  |
| `checkStack`                     | What every deployment's edge has to answer of a stack, and where it does not                                             |
| `checkOnDemand`                  | The routes that run for each request, and the Route Handlers among them whose code does not load                         |
| `deploymentFunctions`            | A build's Functions as Workers, bound as a deploy binds them                                                             |
| `bundleWorker`, `assertHostOnly` | One of the stack's Workers bundled as `wrangler deploy` bundles one, and the check that it holds nothing of a host's own |
| `agentTarget`                    | The deploy target that deploys a build to a stack, through the stack's deploy agent                                      |
| `bundleStackScripts`             | The stack's own Workers, bundled ahead of time, for `startStack`'s `scripts` where upwind's sources are not              |
| `BROWSER_NAVIGATION`             | The headers the check's desktop browser navigates to a page with, for a command that asks for one as it does             |
