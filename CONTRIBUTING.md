# Contributing to upwind

Thanks for looking. upwind is a Next.js deployment adapter and the runtime that serves what it
builds. Everything here is before `1.0`: the deployment bundle carries a version of its own and is
expected to change shape before it settles, and no release carries a compatibility shim for the minor
before it. Issues, questions and pull requests are all welcome.

## Ways to help

| Effort           | What's most useful                                                                                                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **5 min**        | Read [what the adapter reads](packages/adapter/README.md) and [open an issue](https://github.com/arkorlab/upwind/issues/new) about anything that was wrong, missing, or true of your application and not of the document. |
| **An afternoon** | Pick up a [`good first issue`](https://github.com/arkorlab/upwind/labels/good%20first%20issue), or send a small PR — a clearer error message, a comment that names the failure it exists for, a doc fix.                  |
| **Ongoing**      | Tell us what your Next.js application does that this does not serve. A build we have never seen is the most useful thing you have.                                                                                        |

Three kinds of change are contracts with readers outside this repository: a field of the deployment
bundle, the project manifest an edge reads, and the `x-arkor-*` protocol between an edge and a
Function. Please open an issue before writing one of those, so the shape can be agreed first.

When your pull request is merged, or a bug you reported is fixed, you are added to
[the community page](https://upwind.surf/community): your name and picture as they are public on
GitHub, and one line about what you did. Your picture also appears in the preview image shown when
somebody shares a link to the page. If you would rather not be listed, feel free to say so in the pull
request or the issue, or to reach out on [Discord](https://discord.gg/CvcmbJRmD7) at any time.

## Repo layout

```
upwind/
├── packages/
│   ├── core/      # @stayingupwind/core — the vocabulary the others speak: the bundle contract,
│   │              #   the cache's terms, request classification, the host↔application protocol
│   ├── adapter/   # @stayingupwind/adapter — runs inside `next build`, writes the bundle and
│   │              #   builds the Functions that serve it
│   ├── runtime/   # @stayingupwind/runtime — what a deployment's Function runs
│   ├── sdk/       # @stayingupwind/sdk — what an application reads its own storage through:
│   │              #   the D1 database, KV namespace and R2 bucket its deployment published
│   ├── auth/      # @stayingupwind/auth — Better Auth with nothing to configure: the config beside
│   │              #   the app is mounted, given that database, and signed in against upwind itself
│   ├── host/      # @stayingupwind/host — what an edge, its runtime cache and what deploys to them
│   │              #   share: the delivery policy, the pointer, the cache's contracts, storage keys
│   ├── deploy/    # @stayingupwind/deploy — what deploying a build assembles from it: the manifest,
│   │              #   the shells, the cache's seed, the Functions' bindings, the pointer
│   ├── cache/     # @stayingupwind/cache — a deployment's runtime cache: the authority that keeps
│   │              #   its scope, the gateways in front of it, and the client a Function reaches it with
│   ├── edge/      # @stayingupwind/edge — the edge in front of a deployment: shell-first documents,
│   │              #   the build's files and images, prefetch segments, middleware, the cache's reads
│   ├── workflow/  # @stayingupwind/workflow — the World a self-hosted project runs the Workflow SDK
│   │              #   on: its runs, their queue and their streams, in Durable Objects
│   ├── local/     # @stayingupwind/local — a build served on one machine as it is served deployed:
│   │              #   the edge, the runtime cache and the build's Functions under Miniflare
│   ├── upwind/    # upwind — the CLI; `upwind dev` runs a Next.js dev server behind its own door
│   ├── telemetry/ # @stayingupwind/telemetry — what both commands report to PostHog, anonymously,
│   │              #   and the switches that turn it off; bundled into each, never published
│   └── create-upwind/
│                   # create-upwind — `pnpm create upwind`, and the application it writes
├── fixtures/      # applications built against each supported Next.js, one per feature
├── examples/      # applications written to be read and run: Cache Components, Route Handlers in Go and in Rust
├── benchmarks/    # builds measured by hand, on one machine: beside other adapters', and of very large
│                   #   applications
├── AGENTS.md      # what a coding agent working on this repository needs first; CLAUDE.md imports it
├── skills/        # the Agent Skill a coding agent follows to try Upwind on someone's app: shipped in
│                   #   the CLI, and served at upwind.surf/SKILL.md
├── web-site/      # upwind.surf — the project's own site, in English and Japanese,
│                   #   written by create-upwind and built by the released upwind
├── tools/
│   ├── agent-eval/    # applications a coding agent is asked to try upwind on, and what it left changed
│   ├── next-matrix/   # builds those fixtures with each Next.js and checks what came out
│   ├── deploy-tests/  # deploys Next.js's own deploy-mode applications for its suite to run
│   ├── vocabulary/    # holds the packages that serve and deploy a deployment to words any host uses
│   ├── benchmark/     # measures one public Next.js application on two hosts, from a third
│   ├── native-pages-handler-profile/
│   │                  # compiles a fixed Pages application for the adapter's reference of its handler
│   └── *.mts          # what CI's native addon and Pages handler workflows run
├── docs/              # notes that belong to no one package: Node.js 26, native Functions, telemetry
└── .github/
    ├── workflows/ci.yaml                # the checks below and the suites, on every pull request
    ├── workflows/next-matrix.yaml       # the supported Next.js range, checked against Next.js itself
    ├── workflows/deploy-tests.yaml      # Next.js's own deploy suite: on the runner on every pull
    │                                    #   request and every night, on a real host by hand
    ├── workflows/deploy-tests-account.yaml
    │                                    # and on a real Cloudflare account, by three adapters, by hand
    ├── workflows/deploy-cloudflare.yaml # `upwind deploy` against a real Cloudflare account, on `main`
    ├── workflows/go-route-handlers.yaml, rust-route-handlers.yaml, next-go-example.yaml
    │                                    # Go and Rust routes, on a pull request that touches them
    ├── workflows/native-runtime.yaml, native-addon-functions.yaml, node-container-runtime.yaml
    │                                    # the native Node server, native addons, Functions in a container
    ├── workflows/native-pages-handler-profile.yaml
    │                                    # that compiled Pages application, once for each Next.js
    ├── workflows/benchmark.yaml         # those measurements, on a schedule
    ├── workflows/benchmark-publish.yaml # and what records them, apart from what takes them
    ├── workflows/release.yaml           # where a release enters; npm's trusted publisher names this file
    ├── workflows/publish.yaml           # what a release does
    ├── workflows/after-release.yaml     # and what follows one: the pull request that moves the
    │                                    #   site and its documentation to it
    ├── workflows/actions.lock           # every action those use, at its commit
    ├── scripts/verify-release.sh        # whether a release tag's signature and commit hold up
    └── release-signers.asc              # OpenPGP keys allowed to sign release tags
```

The packages under `packages/` are what a release publishes, and all of them move together — all
but a package whose manifest says `private`, which a release leaves out until it is ready to be
published for the first time.
The workspace root, `tools/`, `docs/`, `fixtures/`, `examples/`, `benchmarks/` and `web-site/` are
not — and the fixtures are deliberately outside the pnpm workspace, since a workspace package would
be pinned to the catalog's single Next.js, which is the one thing the matrix exists to look past.

The site is outside it for a reason of its own: it depends on the _published_ `upwind` and
`@stayingupwind/adapter`, so what serves upwind.surf is a release rather than whatever is
uncommitted beside it. It has its own lockfile and its own install, `pnpm lint`, `pnpm knip` and
`pnpm typecheck` do not reach it, and `pnpm format` does. Its own readme says the rest.

## Development setup

Node 26 — the repository names `26.15.1` — and pnpm 12. You do not install pnpm yourself:
`packageManager` names the exact version, and Corepack fetches it. Node 26 requires installing Corepack
separately and enabling it once per machine.

```bash
npm install -g corepack@latest
corepack enable          # once per machine; `pnpm` does not exist until this runs
git clone https://github.com/arkorlab/upwind.git
cd upwind
pnpm install

pnpm build                 # bundles every `dist` a release ships, in dependency order
pnpm typecheck             # tsc across every package, then the root config
pnpm lint                  # ESLint, type-aware, across every package
pnpm format                # oxfmt --check; `pnpm format:write` writes
pnpm knip                  # unused files and unused dependencies
pnpm check:patches         # the rewrites of Next.js's own package still find what they insist on
pnpm check:deploy-tests    # the deploy-mode hooks, against a host that is not one
pnpm check:durable-objects # native namespaces, SQLite storage and source isolation, without a build
pnpm check:cloudflare-workflows
                           # native steps, events and storage, without credentials or a build
pnpm check:workflow-world  # the Workflow SDK's own suite, on the World a deployment keeps its runs in
pnpm check:ai              # the inference contract and local AI isolation, without a remote call
pnpm check:agent-rules     # the agent rules `create-upwind` writes are still Next.js's own
pnpm check:vocabulary      # the packages that serve and deploy a deployment name no host's own parts
pnpm test                  # every suite a package or a tool keeps, under one Vitest runner
```

All but the last are what CI's `check` requires, spread over jobs that run side by side, each of
which builds first where it has to; `pnpm test` is a job of its own beside them. And beside both,
`pnpm audit --audit-level low` over both lockfiles — this one and the site's — so a pull request can
also be stopped by an advisory against something neither of you wrote. The rest of `ci.yaml` mostly
builds whole applications and serves them, fixtures and the site among them, and can be left to CI.

**`pnpm build` comes first, and the order is not cosmetic.** `@stayingupwind/sdk` and
`@stayingupwind/auth` are read through the `dist` they are built into rather than through their
sources, since an application's own bundler reads them and neither can therefore name `src` in
`exports`. A sibling that imports one of them resolves it to declarations that do not exist until
`build` has run, so everything type-aware comes after it — and `pnpm -r` builds in dependency order.
Only packages that write artifacts have a `build` script. Keep `tsc --noEmit` checks in `typecheck`
so that each runs once. With the declarations in place, these checks are independent. The root
`typecheck` uses `--no-sort` to run them in any order within pnpm's normal concurrency limit.
To check just the core package, run `pnpm --filter @stayingupwind/core typecheck`.

`pnpm lint` is type-aware, and the whole workspace in one process runs out of an 8 GB heap. It lints
in three processes, one after another, each with a heap of up to 8 GB, and takes more than ten
minutes; CI lints the same three parts side by side. To lint what you changed, name it:
`pnpm lint packages/<name>`, or `pnpm lint:fix packages/<name>` to have it fixed.

With Bun on `PATH`, run `UPWIND_BUN_INTEGRATION=1 pnpm exec vitest run packages/upwind/test/build/bun-worker-integration.test.ts`
to exercise local KV in a real prerender thread and verify storage cleanup on shutdown.

**A suite lives with what it tests.** `pnpm test` runs what every package and tool keeps under its own
`test/`, each in the environment its `vitest.config.mts` names, and stops with the file's name at a
suite kept anywhere else, which nothing would run. `pnpm test packages/adapter` runs one package's.

**The Agent Skill has one source,** [`skills/upwind/SKILL.md`](skills/upwind/SKILL.md). `pnpm build`
copies it into the CLI's `dist/skills/`. The site serves a committed copy, since it is built from its
own directory: after a change, run `node web-site/scripts/skill.mjs`. The CLI's suite holds the Skill
to the commands and options in this repository, and the site's CI job holds it to the _published_
CLI, because an agent runs `upwind@latest`. So a new command goes into the Skill after the release
that has it, not with the change that adds it: once `upwind` has moved in `web-site/`. The pull
request that [follows a release](#after-a-release) moves it; so does Dependabot, and so does
`pnpm update upwind @stayingupwind/adapter --latest` there.

What this repository matched against Next.js by text — the adapter's rewrites of Next.js's own
output, and the agent rules `create-upwind` copies from it — is checked against Next.js itself,
because text goes stale silently:

| Command                  | What it does                                                                                                                                                                                                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check:patches`     | applies the rewrites that reach Next.js's published package to the installed Next.js. No network, a second or two, and part of CI. `--range` does it for every release the supported range admits                                                                            |
| `pnpm check:agent-rules` | has the installed Next.js write its own agent files into an empty directory, then compares their names and bytes with the files `create-upwind` writes. Instant, and part of CI                                                                                              |
| `pnpm check:matrix`      | builds `fixtures/` with several Next.js versions and checks the bundle that came out — including the eight rewrites aimed at what `next build` _writes_, which no reading of a package can reach. Minutes and a package download per version, so it runs on its own schedule |

None of them is in your way on a normal change: the first two are the fast ones, and `check:matrix`
only matters if you touched `packages/adapter/src/patches/`. (CI does build some of the fixtures
with it on every pull request, with one or two versions.) The patch checks are described in [the
adapter's readme](packages/adapter/README.md), under "Which Next.js".

## GitHub Actions dependencies

Every workflow is covered by `.github/workflows/actions.lock`, which records the direct and
transitive action dependencies at their locked commits. Keep the existing full commit SHA references
and their version comments when changing an action. After adding or removing a workflow or changing
an action reference, regenerate the lockfile from the repository root with the official GitHub CLI
extension. Install the [GitHub CLI](https://cli.github.com/) and authenticate with `gh auth login`
before running these commands:

```bash
gh extension install github/gh-actions-lock --pin v0.4.1
gh actions-lock --no-interactive --no-narrow
gh actions-lock --verify
```

Commit the generated lockfile with the workflow changes; do not edit it by hand. Review changed
commits as dependency updates, and investigate changes to `owner_id` or `repo_id` before accepting
them. `gh actions-lock --verify-local` checks coverage without a network connection; CI runs the full
`--verify` check, which also verifies the locked dependencies upstream. The existing Dependabot
GitHub Actions updates keep lockfile entries in sync for workflows already covered by the lockfile.

## Style

- **oxfmt formats everything.** 100 columns for code. Comments and markdown run past it where the
  prose reads better, and plenty do — the formatter does not reflow them, and neither should you
  just to fit.
- **The em dash is house style here.** So are long sentences that say a whole thought.
- **Comments say why, not what.** This repository is unusually comment-heavy on purpose: a line
  naming the failure a workaround exists for, or the measurement behind a choice, outlives the code
  it sits above. A patch against Next.js's own output without that line is the thing that rots.
- **Say what the code does, not whose platform runs it.** These packages describe a Next.js build
  and the Function that serves it. A host's control plane, topology, or tenancy has no business in
  the prose here, however true it is elsewhere. The packages that serve and deploy a deployment are
  held to that by `pnpm check:vocabulary`, which names each word it refuses and says why
  ([`tools/vocabulary/src/terms.ts`](tools/vocabulary/src/terms.ts)).
- **`knip` fails on an unused file or dependency.** Unused _exports_ are not checked and cannot be:
  every package here is a library whose readers are a host's own code, which is not in this
  repository.

## Releases

Maintainers only. The version of every package moves in lockstep, in a pull request like any
other; a tag is not a place to make a change. A package published for the first time also gets a row
in `PACKAGES` in [`web-site/src/lib/site.ts`](web-site/src/lib/site.ts) — but **after** the release,
not in the bump: that table links to npm, the site deploys when a change lands on `main`, and the
bump lands there before anything is published.

Sign the tag with an OpenPGP key in [`release-signers.asc`](.github/release-signers.asc). The
verifier reads the list from `main`, and refuses an SSH signature. To add or rotate a signer, submit
the public key for review and check its fingerprint with the maintainer. The command below asks for
OpenPGP whatever Git is configured with; where `user.signingkey` is an SSH key, add
`-u <OpenPGP key id>` to it.

Once the bump and signer are on `main`:

```bash
git switch main && git pull
# The name is `v` and the version every package now says — nothing else is accepted. Tag the bump's
# own commit: its merge also carries whatever landed on `main` while the bump was in review.
git -c gpg.format=openpgp tag -s v0.11.0 -m v0.11.0 <the bump's commit>
git push origin v0.11.0
```

Pushing the tag is the whole of a release, for every release that publishes no new name. `verify`
refuses a tag whose packages include one npm has never heard of, because there is no credential here
that could publish it — which is a refusal and not a half-made release. The steps below are what to
do when that is the release you are making.

Everything else is in [`publish.yaml`](.github/workflows/publish.yaml). The workflow verifies the
signature, checks that the signed tag names the requested version and points to a commit on `main`,
and checks that every package has that version. It publishes through npm's trusted publishing,
with a provenance attestation it reads back off the registry afterwards.

**A package published for the first time takes one release that cannot come through there.** npm will
not hold a trusted publisher for a name that does not exist yet, and publishing such a name by hand
would leave a version no provenance covers — which the release after it fails over. The answer, four
times now, has been a temporary `bootstrap` input carrying a token for that one release and removed
again afterwards. **It is not in the workflow today**, because every package has a trusted publisher
of its own again; `@stayingupwind/auth` was the fourth and last to need it, at `0.4.0`.

**Step 0 is therefore to put it back, and to put all of it back.** It is five pieces across two
files, and restoring the interface alone leaves a workflow that either refuses every release or
reaches npm with no credential — so take the commit rather than the list. Retiring it is kept to a
commit of its own for this, carrying nothing else to undo:

```bash
git log -S bootstrap -- .github/workflows/publish.yaml   # the retiring commit is the newest
git revert <that commit>
```

Both files have changed around it since, so the revert stops at conflicts. In each, keep what is there
and put the pieces listed below back beside it.

**And merge that before anything else happens.** A dispatch runs the workflow as the branch it is
dispatched from has it, and a local `uses:` resolves from the same commit as its caller, not from
your working tree — so a restoration that is only local leaves the dispatch in step 3 with no
`bootstrap` input to pass. The bump and the restoration can travel in the same pull request; what
cannot happen is tagging before both are on `main`.

What the commit holds, so you can tell whether you have it all: the `bootstrap` input and the
`npm-token` secret on [`publish.yaml`](.github/workflows/publish.yaml)'s `workflow_call`; the same
input on [`release.yaml`](.github/workflows/release.yaml)'s `workflow_dispatch`, passed through to
the job it calls, with that job mapping `npm-token: ${{ secrets.NPM_TOKEN }}`, since a reusable
workflow gets only the secrets its caller names; `if: ${{ !inputs.bootstrap }}` on `verify`'s
first-publish probe, **without which the dispatch below is refused unconditionally**; the step beside
it that asks whether a credential was passed at all; and the step in `publish` that writes the token
to `~/.npmrc`, **without which the release reaches npm with nothing to publish the new name with**.
Then:

1. **A token, as small as npm will cut one.** Granular, **Packages and scopes → Read and write**,
   limited to the `@stayingupwind` scope, shortest expiry. **Organizations** is not publishing
   permission and buys nothing — and npm answers a token without rights `404 Not Found` rather than
   `403`, so the log reads as though the package does not exist. A new _unscoped_ name cannot be
   asked for this way at all, and needs a registry-wide token; a scoped one can, through its scope.
2. `gh secret set NPM_TOKEN`, pasted rather than passed on a command line.
3. **Dispatch** `Release` with the tag, `dry-run: false` and `bootstrap: true`. The tag still has to
   be pushed first — it is what the dispatch verifies — and **the run that push starts fails, by
   design**: a tag push cannot ask for a credential, so `verify` refuses it over the name npm has
   never heard of, having published nothing. That red run is the guard working. Let it finish — one
   release of a version runs at a time, so the dispatch queues behind it — and the dispatch then
   verifies the same tag the same way and is the release.
4. **Approve the `release` environment.** That gate is the last human checkpoint before something
   that cannot be taken back.
5. **Give the new name a trusted publisher of its own, now that it exists**, so the release after
   this one needs none of the above:

   ```bash
   # The name this release published for the first time — not the last one's.
   npm trust github @stayingupwind/NEW-PACKAGE \
     --file release.yaml --repository arkorlab/upwind \
     --environment release --allow-publish
   ```

   npm 11.15 or later, and it asks for an OTP. `--file` is the **caller's** filename, because npm
   validates the OIDC token's `workflow_ref` and not `job_workflow_ref`. Naming a package that
   already has a publisher is caught: npm answers `409 Conflict`, saying a configuration a token
   could also match exists, and the way past it is
   `npm trust list @stayingupwind/NEW-PACKAGE` for the id, then
   `npm trust revoke --id <id> @stayingupwind/NEW-PACKAGE`. **Name the package in both**: with none
   given, npm reads one out of the nearest `package.json`, which at this repository's root is
   `upwind` — so a recovery run from here would list, and then revoke, the CLI's own publisher. Not
   running this step at all is what nothing catches.

   **And it expires.** npm gives a new configuration **two days to be validated by a successful
   publish**, after which it "can no longer be used or edited" — and this one is made _after_ the
   release that would have validated it, so its two days start with nothing to spend them on. If the
   next release of this package is further off than that, treat the grant as gone: revoke it and make
   it again immediately before that release, which is then the publish that validates it. Checking
   costs an OTP and is worth one.

6. `gh secret delete NPM_TOKEN` and revoke the token. Then two follow-ups: take the `bootstrap`
   input back out, and — now that the name is on npm — give it its row in `PACKAGES` and move this
   project's own pin to the release that is out.

Step 5 is the one with no check behind it, and the expiry above is why that matters beyond
forgetting. By the next release the name exists, so `verify`'s probe is satisfied and a publish with
no trusted publisher — never made, or made and expired — fails partway instead. `npm trust list`
needs an OTP, so nothing in CI can read whether the grant is there, which leaves the last question
before any release that touches a recently added package a person's to ask.

The last thing it does is draft a GitHub Release for the tag. Notes written; the tarballs npm is
serving attached, each checked against the digest npm published beside it; and a bill of materials
for what they carry, in both formats `pnpm sbom` emits. Then it stops. A release here cannot be
changed once it is published, so the draft is made complete and the button stays a person's.

**A GitHub Release that is already published stops the workflow**, before anything reaches npm:
nothing can be added to one, so there would be nowhere to put what the last step drafts. So publish
the draft this makes, and never one made by hand. `0.7.0` went the other way round, its release live
before its packages, and publishing them took a temporary input on both workflows, removed since.

Two things are load-bearing and easy to break by tidying: the **filename** `release.yaml`, which
npm's trusted publisher is configured with, and the `release` environment the publishing job
declares, which npm requires as a claim.

### After a release

Publishing the draft starts [`after-release.yaml`](.github/workflows/after-release.yaml), which
opens a pull request named `chore(web-site): install <version>, and name it as the release`. It
holds what follows a release by rule:

- `web-site/package.json` and its lockfile, at the release;
- every mention that names the release: the banner the CLI prints, the table in Release status with
  the day npm published each package, the sentence under each `Next release` mark. In the
  documentation in both languages, in `web-site/src/lib/docs/`, and in the two READMEs here.

It writes no sentences. "From 0.9.0, …" is history and stays. What takes a person is listed in the
pull request, each with a link to its line:

- every `Next release` mark the release carries, to be rewritten as "From <version>, …";
- every sentence that counts releases up to the last one ("0.8.0 and 0.9.0", "up to 0.9.0");
- every mention it could not read;
- and the "What changed from …" section of Release status, which nobody has written yet.

It reads [`docs/`](docs) and the Agent Skill as well, lists what they still say of the last
release, and changes neither. Push what is listed to the pull request's branch,
`after-release/<version>`. **While anything is left the pull request is a draft, and is not to be
merged**: with the numbers moved and a mark still on, a page says the release lacks what it has.

- **CI waits to be approved.** GitHub starts no workflow on a pull request that a workflow opened
  until someone with write access chooses "Approve workflows to run" on it. A push to the branch by
  a person starts CI as well.
- **The repository has to allow the pull request.** Settings → Actions → General → Workflow
  permissions → "Allow GitHub Actions to create and approve pull requests". Without it the job
  fails, says so, and takes its branch back.
- **For a release tagged before the workflow was on `main`, or to do one again,** dispatch `After a
  release` with the version. It defaults to a dry run, which puts the description in the run's
  summary and opens nothing. A branch that is there already is never pushed over: delete it first.

[`web-site/scripts/release.mjs`](web-site/scripts/release.mjs) decides what moves, and runs by hand
too: `node web-site/scripts/release.mjs 0.10.0 --dry-run` says what a release would move before
there is one. Its rules read the words around a version, so a sentence that is reworded can stop
being read. Nothing is lost when it does: a mention no rule reads is listed, never moved. Add a
rule there when a kind of sentence is listed release after release.

It reads for the release that Release status names, and for no older one. What one pull request
leaves behind, the next does not list again: `--from 0.8.0` reads for that release instead.

## Pull request guidelines

We would rather read a rough PR than not see it. Tiny ones — a typo, a smoother sentence, a clearer
error — are genuinely welcome. Please don't let any of this stop you:

- **Size doesn't matter.** A large diff is fine. We would much rather split it up on our side than
  have you sit on it.
- **A sparse description is OK.** We will ask follow-ups in review rather than bounce the patch.
- **A test is welcome, not required.** Where the package you changed has suites, one that fails
  without your change says it best. Elsewhere, if your change fixes something you can demonstrate,
  the most useful thing you can include is how to see it: the `next build` that produced it, the
  route, and what was served instead.
- **Breaking changes are fine** before `1.0`, including to the bundle. Say so in the description —
  a host reads these fields, and a release note that stays honest is worth more than a shim.

## Reporting bugs and security issues

- **Bugs**: [GitHub Issues](https://github.com/arkorlab/upwind/issues/new). Your Next.js version,
  the relevant `next.config`, and what was served instead of what you expected go a long way; a
  one-line "this is broken" still beats not reporting it. If we cannot reproduce it we will ask on
  the issue — most stalled bugs are waiting on context only the reporter has.
- **Security**: please do not file a public issue. Report it as [SECURITY.md](SECURITY.md) describes.

## Code of conduct

Be kind, assume good faith, and keep technical disagreement technical. Anything else — harassment,
personal attacks, exclusionary behaviour — is grounds for being asked to leave. The maintainers'
call is final.

## License

By contributing, you agree that your contributions will be published under this repository's terms:
[MIT](LICENSE-MIT) or [Apache 2.0](LICENSE-APACHE), at the recipient's option, with the
[NOTICE](NOTICE) that Apache 2.0 asks be passed along. Opening a pull request is deemed to
constitute this agreement.

What a later release is licensed under may change. This file does not ask you to agree to that in
advance: what you grant by opening a pull request is the two licenses above, and nothing beyond
them.
