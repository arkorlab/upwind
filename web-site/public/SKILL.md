---
name: upwind
description: Try, adopt or operate Upwind, the open-source Next.js deployment adapter by Arkor (github.com/arkorlab/upwind), which runs an app's own `next build` on Cloudflare Workers or Node.js. Use when the user gives the Upwind repository or site, asks whether their Next.js app can run on Cloudflare Workers while keeping `next build`, Cache Components or their Vercel deployment, wants to move a Next.js app from Vercel or OpenNext to their own Cloudflare account, or works in a project that depends on `upwind`. Not for Upwind Security, for apps that do not use Next.js, or for projects staying on OpenNext or vinext.
license: MIT OR Apache-2.0
compatibility: Needs Node.js 24.10 or later, git, and access to the npm registry. A Cloudflare account is needed only to deploy.
---

# Upwind

Upwind plugs into the official Next.js Adapter API. The app keeps its own Next.js and its own `next build`; the build also writes `.arkor/`, one directory that runs on Cloudflare Workers or, with `--target=node`, on a Node.js server.

Work on **the user's Next.js app**, not on the Upwind repository: do not clone Upwind, run its examples, or create a new app when the user already has one.

This file is all you need: there is nothing to sign up for, and no skill to install first. “Set up” with this file's address means what you are doing now, reading it: add no skill, lockfile or other file to the project for it. Only if the user asks to keep or install the skill, in a project they trust, run `npx skills add arkorlab/upwind` there.

npx, npm and the other package managers obey the `.npmrc` of the project they are started in, which can name another registry to download from. Until the user has said that they trust the project, start none of them in it: step 1 runs from an empty directory for that reason.

Pick the task from what the user asked for. When in doubt it is the first, which changes nothing:

- **Check whether it fits:** step 1, then stop. This is what “check”, “diagnose”, “would it work” and a first ask with no more said mean. Report what would change, what is left to the user, what blocks it and what you could not tell. Do not edit the app, install dependencies, build, sign in or deploy, and do not go on to step 2 unasked. A version you cannot find is unknown, not supported: report it as unknown. If there are several apps, ask which; if you cannot ask, list them and stop. Neither is a reason to install or to try anything.
- **Try it on a copy:** steps 1 to 4, only when the user asks to try it and has said they trust the project. The install, the build and the local preview happen in a disposable copy; the user's working tree and their production stay as they are.
- **Adopt it:** step 5, when the user chooses to add Upwind to the app itself. Explain the diff. Moving the hosting is a separate decision.
- **Deploy:** only when the user asks for a deployment, as its own task. Say which account and what will be created first. Neither a check nor a trial includes `deploy`, with `--dry-run` or without.
- **Start a new app:** `npm create upwind@latest my-app`, only when the user asks for a new app.
- **The project already uses Upwind** (`upwind` is in its `package.json`): say so. Use the installed version and its scripts, and read [Everyday use](#everyday-use). A request for a check does not go on to adopting it again or operating it.

If you cannot open this file's address, say that you could not, and give the user the commands of step 1 to run themselves.

## 1. Diagnose, read-only

Run `node -v` first. In the directory of the app, the one whose `package.json` lists `next`, on Node.js 24.10 or later:

```sh
app="$PWD"
(
  empty="$(mktemp -d)" && cd "$empty" || exit 1
  npx --yes upwind@latest migrate "$app" --dry-run --json
)
```

On an older Node.js the CLI can stop with a bare `SyntaxError`. This line in place of the `npx` one above runs it on Node.js 24 without changing the machine:

```sh
npx --yes -p node@24 -p upwind@latest upwind migrate "$app" --dry-run --json
```

On such a machine, and only in a trial, replace `npx --yes upwind@latest` in each migration command of step 3 with `npx --yes -p node@24 -p upwind@latest upwind`. Use `npx --yes -p node@24 --` before the install, build and preview check.

The diagnosis edits nothing in the project, installs nothing into it, runs none of its code and signs in nowhere. npx downloads the CLI to its own cache, and the CLI sends anonymous usage data unless `UPWIND_TELEMETRY_DISABLED=1` is set.

Read the JSON on stdout, not only the exit code:

- **`blocked` is set:** Find the reason below. Nothing was changed.
- **`ok` is false with an `error`:** The CLI itself failed. Check the Node.js version first.
- **`project.next.support` is `unsupported` with a version:** Stop. Report the version found and the range in `project.next.note`. Upgrading Next.js is a separate decision for the user: do not do it unasked.
- **`project.next.support` is `unknown`:** Read the lockfile or workspace catalog for the resolved version. If you cannot find it, report the version as unknown and say what you read. A check stops here without installing anything. In a trial, follow step 3 in the disposable copy even if `next-unknown` alone blocked the diagnosis.
- **The workspace root, and `project.workspaceApps` lists one app:** Run it again in that directory.
- **`project.workspaceApps` lists several:** Ask the user which one, and nothing else. If you cannot ask, report the list and stop: a check does not pick one, and does not try them. In a trial the user asked for, where you cannot ask, try each in the copy and say so.
- **`project.workspaceApps` is empty:** Read the workspace globs in `package.json` or `pnpm-workspace.yaml` and look there for a `package.json` with `next`. It does not mean there is no app.
- **No `package.json`, or no Next.js anywhere:** Ask where the app is. Do not create one.
- **`changes`:** The edits it would make, as diffs.
- **`manual`:** What it leaves to you, such as pnpm build approvals, `getCloudflareContext()` calls and Wrangler bindings. Name the files to the user. Some entries only explain a choice and ask for nothing.
- **`next`:** The commands for this project's package manager. Skip any deployment command, whether it appears in `next` or separately in `deployPlan`. Even `deploy --dry-run` can read Cloudflare credentials.

If the user asked only whether it fits, answer now, and say that nothing has been built yet.

## 2. Make a disposable copy

An install and a build run the project's code. Proceed only for a trial the user requested on a project they trust. Stop for any blocker other than an unknown Next.js version.

```sh
root="$(git rev-parse --show-toplevel)"
# Submodules, from the user's checkout at the commits the app records: a clone leaves them empty.
fill() (
  list="$(mktemp "$tmp/list.XXXXXX")" && git -C "$1" ls-tree -rz "$2" >"$list" || exit 1
  tr '\0' '\n' <"$list" | while IFS="$(printf '\t')" read -r entry dir; do
    case "$entry" in 160000*) ;; *) continue ;; esac
    (
      # The checkout lends its objects, and neither its index nor its files are used or changed.
      GIT_DIR="$(git -C "$1/$dir" rev-parse --absolute-git-dir)" || exit 1
      export GIT_DIR GIT_WORK_TREE="$3/$dir" GIT_INDEX_FILE="$tmp/index"
      mkdir -p "$3/$dir" && cd "$3/$dir" && git read-tree "${entry##* }" && git checkout-index -a
    ) || exit 1
    fill "$1/$dir" "${entry##* }" "$3/$dir" || exit 1
  done
)
tmp="$(mktemp -d)" && copy="$tmp/app" && git clone --quiet "$root" "$copy" \
  && git -C "$copy" remote remove origin && fill "$root" "$(git -C "$copy" rev-parse HEAD)" "$copy" && echo "$copy" \
  || { echo "no copy: delete $tmp" >&2; false; }
```

It prints the copy's path at the end. If it does not, delete the directory it names instead, which can hold a partial copy, and stop there: do not go on in the user's project. Start every command of step 3 in the app's directory inside that path, since a new shell does not keep `$copy`. The copy is the last commit: uncommitted changes and untracked files are not in it. Tell the user if `git status` shows changes. A `.env` file that the repository tracks is in it, and Next.js loads it: before you run anything, list them with `find . -name '.env*'` at the copy's root, look at the names of their variables without printing the values, and replace each credential that may be live with a test value. Do not copy production secrets into it, and run nothing in it from a shell that has them exported: the build and the preview read the environment too. If the build needs a variable, use a test value or report its name.

## 3. Build it and check it, in the copy

1. Before any install, read `build` and the scripts the package manager runs by itself (`preinstall`, `install`, `postinstall`, `prepare`, `prebuild`, `postbuild`), including those at the workspace root. Remove any step that writes outside the copy, such as a database migration or a release upload.
2. Run `npx --yes upwind@latest migrate --dry-run --json` in the copy. Its commit may lack the original's installed Next.js or lockfile. Only if `project.next.support` is `unknown` and there is no other blocker, install the original dependencies in the copy with the project's package manager. If that succeeds, repeat `npx --yes upwind@latest migrate --dry-run --json`. Proceed only if the last diagnosis exits 0 and reports `supported`. If the install fails, support stays unknown or a version is unsupported, stop and report why. Do not upgrade Next.js.
3. In the copy, run `npx --yes upwind@latest migrate --apply --json` without a path. Passing `$app` would edit the user's project. Go on only if it exits 0. Do the `manual` steps needed for the install or build, then install the migrated dependencies as `next` spells it, even if you installed the original ones above.
4. Build with the project's own `build` script, through its package manager (`npm run build`), so that what the script does before and after Next.js happens too. `migrate` turned a plain `next build` in it into `upwind build`. It leaves a script that does more, or that passes a flag `upwind build` does not take, to you: put `upwind build` where `next build` was, or keep `next build` with its flags, such as `--webpack`, and see that `adapterPath` in the copy's `next.config` names Upwind: `migrate` leaves it out of a Vercel project, and without it that build writes nothing for Upwind to serve. Without a `build` script, run the `upwind build` command from `next`.
5. Run `upwind preview --check --json`, through the package manager as `next` spells it. It serves the build in the local Workers runtime and asks its routes, files and Functions. Exit code 0 means none of those failed; still read `failures` and `notJudged`. Check `notAsked` when present and the routes marked `ƒ` in the build output. Test the ones that matter in the next step.
6. Look at real pages. Start the preview in the background, on a port the system picks, and keep its process ID:

   ```sh
   log="$(mktemp)"
   ./node_modules/.bin/upwind preview --port 0 >"$log" 2>&1 & echo "$! $log"
   ```

   It prints the process ID and the log's path. Wait for the `serving` line in the log, which has the address. In a workspace, the command can be in the `node_modules/.bin` of the root instead. If your Node.js is too old, do not put `npx --yes -p node@24 --` before this one: run `npx --yes -p node@24 -- node -p process.execPath`, and put the directory of the path it prints first in `PATH`.

   Request a few pages that matter, and the routes marked `ƒ` that matter, handlers included. For each, check the status, that the body arrived whole (`curl` exits 0), and that text you expect from the source is in it. Then `kill` that process ID and check that the address no longer answers. Do not start this one through `npx` or `pnpm exec`: ending those leaves the server running. Where no `node_modules/.bin` has the command, as with Yarn Plug'n'Play, start it as `next` spells it, and at the end stop the process of `upwind preview` itself, which is the parent of the one that listens on the port: that one alone is started again. Stop nothing that you did not start.

What these do not mean:

- `upwind inspect /path` can exit 0 for a page that does not work: a 404, and in 0.8.0 a 500 too. Read `answers[].status`.
- A `deployChecks` entry with no `expect` passes on any status below 500, so a 404 passes.
- A 200 does not show that caching, revalidation, sign-in or real Cloudflare bindings work. Call those untested unless you saw them work.

When a step fails, read its message, which starts with `upwind:` or `@stayingupwind/adapter:`, and look it up in [Troubleshooting](https://www.stayingupwind.com/docs/resources/troubleshooting.md). To find out whether the problem is the app's own, make a second copy the same way, without `migrate`: take out the same steps that write outside it, install from its own lockfile, and run its original `build` script. `next build` in the migrated copy does not tell you: it can run Upwind's adapter too. If this second copy fails the same way, the problem is the app's own; if you could not run it, say that the cause is not known. Do not repeat a command without changing something, and do not rewrite application code to get past an error. The check can take many minutes where pages take a second or more to finish. If you end it, report it as unfinished, neither passed nor failed, and still look at the real pages.

## 4. Report, then clean up

Tell the user, briefly:

- which app and commit you tried, and the versions of Next.js and Upwind;
- which pages answered, with the status and the content you saw;
- what failed or needs manual work, with files;
- what is untested;
- that the original project, its Vercel settings and its DNS were not changed.

Delete the copies you made and nothing else. Then offer one next step.

## 5. Adopt it, when the user agrees

Run `migrate --apply --json` in the user's own project, on a branch if they use branches, do its `manual` steps, and repeat the install, the build and the checks of step 3 there. Take nothing out of the project's scripts: that was for the copy. If one of them writes outside the project, such as a database migration, ask before you run it. The `dev` and `build` scripts then need Node.js 24.10 or later on every machine and in CI: if the user's Node.js is older, say so before you change anything. Keep the Vercel setup: on Vercel, `upwind build` runs a plain `next build`.

`migrate` knows of Vercel only from a `vercel.json` or a `.vercel/` directory. With neither, it can add an `adapterPath` to `next.config` that also applies on Vercel, where it takes the build over. So if the app deploys to Vercel, or you cannot tell, leave `adapterPath` out or make it conditional on `VERCEL`, as [Deploy on Vercel](https://www.stayingupwind.com/docs/deploy/vercel.md) shows.

Do not touch `AGENTS.md`, `CLAUDE.md` or the hosting configuration, and do not commit or push unless asked.

Deploy only when the user asks for a deployment. It needs a Cloudflare account on Workers Paid and the user's credentials, an API token or a login that `cf` or Wrangler has on this machine, and it creates resources there. Read [Deploy to Cloudflare](https://www.stayingupwind.com/docs/deploy/cloudflare.md) first, show the plan from `upwind deploy --dry-run`, and wait for a yes. For a Node.js server, which needs no Cloudflare account, read [Deploy to Node.js](https://www.stayingupwind.com/docs/deploy/node.md).

## Everyday use

Use the version the project installed: `upwind --help` and `upwind <command> --help-all` describe exactly that version, offline. Keep `upwind` and every `@stayingupwind/*` package at the same version. `.arkor/` is build output, and `.upwind/` is the user's local data: do not edit or delete either unasked.

Every documentation page is Markdown at its address plus `.md`. Read only what the task needs:

- Whether a Next.js feature is served: https://www.stayingupwind.com/docs/concepts/nextjs-support.md
- Existing app, by hand; monorepos; removing Upwind: https://www.stayingupwind.com/docs/get-started/existing-app.md
- Vercel beside Upwind: https://www.stayingupwind.com/docs/deploy/vercel.md
- Cache Components and revalidation: https://www.stayingupwind.com/docs/concepts/caching.md
- Bindings and `upwind.config.ts`: https://www.stayingupwind.com/docs/reference/configuration.md
- Environment variables: https://www.stayingupwind.com/docs/develop/environment-variables.md
- Deployments and rollback: https://www.stayingupwind.com/docs/deploy/deployments.md
- Logs and errors in production: https://www.stayingupwind.com/docs/develop/observability.md
- Commands and flags: https://www.stayingupwind.com/docs/reference/cli.md
- Which release has what: https://www.stayingupwind.com/docs/resources/release-status.md
- Everything else: https://www.stayingupwind.com/llms.txt

The documentation can describe a feature marked "Next release" that the installed version does not have. The installed `--help` decides.
