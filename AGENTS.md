# Working on this repository

These instructions are for changing Upwind itself. **To use Upwind on a Next.js app, stop here**: work
in that app, not in a clone of this repository, and follow
[`skills/upwind/SKILL.md`](skills/upwind/SKILL.md).

[`CONTRIBUTING.md`](CONTRIBUTING.md) has the layout of the repository, the setup, every check and the
style. What is easiest to get wrong:

- **Node.js 26 and pnpm 12**, at the versions `package.json` names. Run `pnpm install`, then
  `pnpm build` before anything type-aware: siblings read the SDK and auth packages through their
  `dist/`.
- **Check what you changed:** `pnpm test packages/<name>`, `pnpm --filter <package> typecheck`,
  `pnpm lint packages/<name>` (with no name it takes every package, and more than ten minutes),
  `pnpm lint:fast` (oxlint, the whole workspace in seconds; a subset, so ESLint still decides),
  `pnpm format:write` and `pnpm knip`.
- **`web-site/` is its own project**, with its own lockfile and its own `AGENTS.md`. It is built with the
  published `upwind`, not with this source, and a merge to `main` deploys it. Each documentation page
  has an English file and a Japanese one: change both, then run `node web-site/scripts/docs/check.mjs`.
- **`main` is ahead of npm.** Do not tell users to run what no release has: the documentation marks it
  "Next release", and the Agent Skill leaves it out.
- **`skills/upwind/SKILL.md` is the source of the Agent Skill.** After changing it, run
  `node web-site/scripts/skill.mjs`.
- **Never run `upwind deploy`, or the checks that deploy, against an account** unless you were asked to.
  Leave `fixtures/` and `packages/create-upwind/templates/` in the shape they are in: they are inputs,
  not code to tidy.
- Comments say why, and name the failure a workaround exists for.
