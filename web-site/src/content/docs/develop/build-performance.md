---
title: Build performance
description: What `upwind build` reuses of the build before it, how to keep that between CI runs without publishing old data or sharing secrets, and what builds were measured to take in time, CPU and memory.
---

A project is built many times for each time it is released: for every push to a pull request, for every preview, and by every coding agent that checks its own work. Most of those builds compile an application that has hardly changed. This page says what a build reuses of the one before it, how to keep that between CI runs, and how much time, CPU and memory to plan for.

:::prompt{title="Have this project's builds reuse their work" description="Paste into a coding agent in your Upwind project. It measures a repeated build, adds the cache step to your CI, and reports what it changed."}
Make the repeated builds of this Upwind project reuse what the build before them compiled. Follow https://upwind.surf/docs/develop/build-performance.

1. Run the project's `build` script twice with the package manager this project already uses, changing nothing in between, and report how long each took. The second should be several times faster. If it is not, look for what removes `.next/cache` (a `clean` step in the script, a new container for each build) or turns the cache off (`experimental.turbopackFileSystemCacheForBuild: false` in `next.config`), and report it.
2. Find the CI workflows that run `upwind build` or `upwind deploy`. Where the build is given no secrets and is not deployed, add a step before it that restores and saves `.next/cache/turbopack`, `.next/cache/upwind` and `.next/cache/.tsbuildinfo` of the app, in the app's own directory if this is a monorepo. On GitHub Actions use `actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0` with the key and `restore-keys` from the page.
3. Where the build is deployed, by that workflow or by a later one that takes its `.arkor/`, add a step that only restores the same paths, `actions/cache/restore` at the same commit, and save nothing: the keys that build made would be in the cache. If every workflow deploys what it builds, tell me that nothing saves a cache yet.
4. Where the build is given a secret, by its step, its job or the whole workflow, leave `.next/cache/turbopack` and `.next/cache/upwind` out of what is saved, and tell me which secret it is. What a build is given can end up in what it keeps, and other people may be able to read a CI's cache.
5. If a workflow already caches the whole of `.next/cache`, narrow it to the same paths, and tell me: the rest holds the data that earlier builds fetched, and the keys they made.
6. Do not cache `.arkor/`, `.next/server` or any environment file, and do not skip type checking or any other step of the build to save time.
7. Check that the YAML is valid.

Do not change application code or `next.config`. Report the files you changed, the secrets you found, by name and never by value, and the times of the two builds.
:::

## What a build reuses

`upwind build` runs your project's own `next build`, then makes `.arkor/` out of what that wrote. Each half keeps what it compiled under `.next/cache`, and the next build compiles what has changed since. There is nothing to turn on.

| What is kept                                                                     | Where                      | Who keeps it                                             |
| -------------------------------------------------------------------------------- | -------------------------- | -------------------------------------------------------- |
| Your source, as Turbopack compiled it                                            | `.next/cache/turbopack`    | Next.js, from 16.3                                       |
| What TypeScript knew, for a check of what has changed                            | `.next/cache/.tsbuildinfo` | Next.js, where `tsconfig.json` turns `incremental` on    |
| The server files, as compiled for the Function :badge[Next release]{tone="next"} | `.next/cache/upwind`       | Upwind. In 0.9.0 it holds React's and Next.js's own code |

Nothing else is carried over. Every build checks the types, prerenders the pages and audits the finished Function, and a build that reused its cache writes the same code as a build from nothing, byte for byte.

### When a server file is compiled again

`next build` writes the files of the route you edited anew and leaves the others as they were, so an edited page is usually a file or two. Upwind compiles a server file again when anything it was compiled from is no longer what it was :badge[Next release]{tone="next"}:

- its text, or the text of its source map where the Function carries maps;
- which packages it can import: one it asks for was installed, or removed (a package's own code is read by every build);
- what the build compiles it for: the Function's kind, the WebAssembly it carries, the module that holds the OpenTelemetry API;
- the version of Upwind, of its bundler or of Node.js.

A file that loads a native addon is compiled by every build, because what it becomes depends on the binaries beside it.

An entry that cannot be read, because the disk was full or the build was stopped, is compiled again too. A cache that cannot be written costs time and never the build. To start from nothing, delete `.next/cache`.

### How much room it takes

Upwind's part is about as large as your server code: 15 MiB for the 13 MiB application measured below, and 2 MiB of that once a CI has compressed it. What no build has asked for in the three days before the last one is deleted, as Turbopack deletes its own, and so is the oldest of anything past 1 GiB.

## Keep it between CI runs

A CI job starts without `.next/cache`, and so compiles the whole application for every push. Restore what the last job compiled before the build, and save what this one did after it. Save only where the build is given no secrets and is not deployed, for the reasons [below](#who-may-read-and-write-it). The job that checks your pull requests and your main branch is the place for it. On GitHub Actions one step does both:

```yaml title=".github/workflows/build.yaml (step, before the build)"
- uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0
  with:
    path: |
      .next/cache/turbopack
      .next/cache/upwind
      .next/cache/.tsbuildinfo
    key: next-${{ runner.os }}-${{ github.sha }}
    restore-keys: next-${{ runner.os }}-
```

- **The key names the commit**, because GitHub never writes to a cache it has saved. `restore-keys` finds the newest one there is.
- **No hash of the lockfile or the source.** Next.js and Upwind each know what an entry was compiled from, and compile what has changed. A key that changes with the lockfile only throws the rest away.
- **In a monorepo**, write the paths from the repository's root: `apps/web/.next/cache/turbopack`.
- **The cache costs room.** The application measured below saves 52 MiB for each commit, nearly all of it Turbopack's. GitHub keeps 10 GB for a repository by default, and deletes what was used longest ago. To save on your main branch alone, and only restore in pull requests, use `actions/cache/restore` and `actions/cache/save`.
- **Where the build is deployed**, restore what that job saved and save nothing: use `actions/cache/restore` in place of `actions/cache`, with the same `path`, `key` and `restore-keys`.

On another CI, restore and save the same three paths.

### Why not the whole of `.next/cache`

Next.js's own recipe restores all of it, `fetch-cache/` too: what `fetch` returned while pages were prerendered, where the page asks for it to be cached. A build that restores it can publish old data. With Next.js 16.5.3, a page that reads `fetch(url, { cache: 'force-cache' })` was prerendered with the answer the build before had been given, after the server had begun to give another. The rest also holds the keys that the [next section](#who-may-read-and-write-it) is about.

### Who may read and write it

**Give no secrets to a build that saves its cache.** What a build is given can end up in what Next.js keeps, and a CI lets others read it: on GitHub, [a pull request can restore the caches of the branch it is opened against](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching#restrictions-for-accessing-a-cache), from a fork too. The build job of [Deploy from CI](/docs/deploy/ci#build-without-credentials-deploy-with-them) is given none, and the job that holds them builds nothing.

**Do not save the cache of a build that is deployed.** A build makes keys of its own, for Draft Mode and Server Actions, and what it keeps can hold them. Whoever has the keys of a deployment can see its drafts, and can read and forge the values that Next.js encrypts for its Server Actions. A build that restores these three paths makes new keys, and writes none of the old ones into its output.

**If your build needs a secret**, as one that reads a database while it prerenders does, leave `.next/cache/turbopack` and `.next/cache/upwind` out of the paths. Upwind's part holds your compiled server code, and with it every value that the build writes into that code, as `env` and `compiler.defineServer` in `next.config` have it do. Keep that part only if you are sure that no secret is among them.

**Restore only what a branch you trust has saved**, because what a build restores ends up in what it deploys. On GitHub that is how the step above works: a cache saved by a pull request can be restored by that pull request alone, and `main` restores what `main` saved. On a CI that shares one cache between all branches, give pull requests a prefix of their own.

## What builds were measured to take

A generated application with 13 MiB of server code, 40 routes that render per request and 20 prerendered pages. Each number is the median, with the range of all the builds in brackets.

| The build                                     | Upwind       | Time               | CPU time           | Peak memory             |
| --------------------------------------------- | ------------ | ------------------ | ------------------ | ----------------------- |
| The first, with nothing kept                  | 0.9.0        | 13.1 s (12.9–13.7) | 38.4 s (37.8–39.5) | 1,876 MiB (1,849–1,899) |
| The first, with nothing kept                  | Next release | 11.4 s (11.2–11.6) | 37.3 s (36.7–38.3) | 1,390 MiB (1,335–1,436) |
| One page edited, in the same directory        | 0.9.0        | 6.1 s (5.7–6.4)    | 10.6 s (10.1–11.3) | 1,814 MiB (1,775–1,863) |
| One page edited, in the same directory        | Next release | 3.2 s (3.1–3.3)    | 6.0 s (5.9–6.4)    | 736 MiB (721–763)       |
| One page edited, with only the cache restored | 0.9.0        | 5.9 s (5.9–6.5)    | 10.4 s (10.1–11.3) | 1,840 MiB (1,797–1,873) |
| One page edited, with only the cache restored | Next release | 3.1 s (3.0–3.2)    | 5.9 s (5.7–6.1)    | 733 MiB (717–739)       |

Four builds of each kind, and eight of an edited page, the two versions in turns on 2026-12-27; none failed. Next.js 16.5.3 with Turbopack, Node.js 26.15.1, on a Linux virtual machine with 4 vCPUs of an Intel Xeon at 2.10 GHz and 15 GiB of memory. CPU time and memory are those of all the build's processes together. Restoring the cache is not counted: here it took a third of a second to unpack, and a CI downloads it first.

- **From the first build to the ones after it** is mostly Next.js's doing: Turbopack compiles your source once. That works in 0.9.0 too.
- **From 0.9.0 to the next release** is Upwind's: it no longer holds the whole Function in memory to compile it, and no longer compiles again what has not changed.
- **What is left of a repeated build** is starting Next.js, loading each route to read its configuration, prerendering the pages and putting the Function together. That is done every time, because nothing says beforehand that its result is still right.
- **Your application will differ.** Run your build twice, and look at the second.

To measure an application of another size or shape, or another version, use [`benchmarks/large-app`](https://github.com/arkorlab/upwind/tree/main/benchmarks/large-app), which made this table.

## When a build does not reuse anything

| What you see                                                | Why                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every build takes as long as the first                      | `.next` does not outlive the build. A `clean` step or `rm -rf .next` in the script removes it, a container starts without it, or a CI job does not restore it. Next.js before 16.3 keeps nothing of a Turbopack build unless `experimental.turbopackFileSystemCacheForBuild` is on |
| The first build after an upgrade takes as long as a new one | Turbopack keeps a cache for each version of Next.js, and Upwind compiles again for a new version of itself, its bundler or Node.js. The build after that is quick again                                                                                                            |
| A new checkout or `git worktree` takes as long as a new one | Its `.next` is its own                                                                                                                                                                                                                                                             |
| Your CI restores the cache, and saves none                  | The key was used before. Put the commit in it, as above                                                                                                                                                                                                                            |

A variable that is different in every run, such as a commit or a build number, throws nothing away. Only the files that read it are compiled again. The same goes for `headers` and `env` in `next.config`.

## Related

::::cards
:::card{title="Deploy from CI" href="/docs/deploy/ci"}
The whole workflow the cache step goes into.
:::

:::card{title="Large applications" href="/docs/develop/large-apps"}
What happens past 64 MiB of code in one Function.
:::

:::card{title="Build output" href="/docs/concepts/build-output"}
What `.arkor/` holds, and what each build writes to it.
:::

:::card{title="Coding agents" href="/docs/get-started/agents"}
What an agent needs to work on an Upwind app.
:::
::::
