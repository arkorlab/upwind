import { readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * What a scaffolded project tells a coding agent, which is what Next.js tells one.
 *
 * The file below is Next.js's own, verbatim. The block is `buildAgentRulesBlock()` in
 * `next/dist/server/lib/generate-agent-files.js`, and writing it as `AGENTS.md` is what
 * `create-next-app` does (`helpers/generate-agent-files.ts`) for every project it makes. Next.js is
 * MIT-licensed, Copyright (c) 2025 Vercel, Inc.; the attribution is in this package's `NOTICE` and
 * the licence text in `LICENSE-MIT`, both of which ship with it.
 *
 * Until 16.4 there were two files: `AGENTS.md`, and a `CLAUDE.md` beside it that imported it
 * (`@AGENTS.md`). 16.4 writes `AGENTS.md` alone, from `create-next-app` and from `next dev` both,
 * and so does this.
 *
 * **Not a word of this may change.** `hasCurrentAgentRules()` compares the block a project holds
 * against the one Next.js would write — byte for byte, once line endings are normalised — and
 * `next dev` rewrites a block that does not match. A sentence improved here would be an
 * uncommitted change in the tree of everyone who runs `next dev` directly, which a project this
 * writes supports on purpose: `next.config.ts` names the adapter so that Next.js's own commands
 * do the same thing upwind's do.
 *
 * Which is why the block goes on saying it is "written and re-added by `next dev`" when, in a
 * project run by `upwind dev`, it is `upwind dev` that re-adds it (`upwind`'s
 * `src/dev/agent-rules.ts`, which asks the project's own Next.js to do the writing). Correcting
 * that sentence would cost exactly the byte equality the sentence is about.
 *
 * And for the same reason the scaffolded project carries no notice of its own. A byte added to
 * `AGENTS.md` is the byte equality above, broken, and a `NOTICE` file beside it is a file nobody
 * asked this to write into their application — `create-next-app`, which is Vercel's own and writes
 * this same text, writes neither. The notice this text needs is this package's, which is where a
 * copy of the text actually lives and is distributed from.
 */

/**
 * `AGENTS.md`, whole. The empty last element is the trailing newline Next.js writes.
 *
 * A list of lines rather than a template literal because the text is full of backticks, and a
 * version of it escaped for JavaScript is a version nobody can compare against the original by
 * eye — which is the one thing anybody will ever need to do to it.
 */
const AGENTS_MD = [
  '<!-- BEGIN:nextjs-agent-rules -->',
  '',
  '## This is NOT the Next.js you know',
  '',
  "This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.",
  '',
  'This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.',
  '',
  '<!-- END:nextjs-agent-rules -->',
  '',
].join('\n');

export async function writeAgentRules(target: string): Promise<void> {
  await writeFile(path.join(target, 'AGENTS.md'), AGENTS_MD);
}

/** `generate-agent-files` as an importer receives it: its exports, or all of them under `default`. */
type NextModule = Record<string, unknown> & { default?: Record<string, unknown> };

/**
 * One of Next.js's writers, from whichever of the two places it arrived.
 *
 * Both shapes, because Node's lexer reads the names out of some CommonJS modules and not others, and
 * the one it cannot read arrives with all of `module.exports` under `default`. Given a signature on
 * the way out, since what comes back from a `find` over `unknown` is only a `Function`, and calling
 * one of those is a call nothing has checked.
 */
function writerOf(module: NextModule, name: string): ((dir: string) => unknown) | undefined {
  return [module[name], module.default?.[name]].find((value) => typeof value === 'function') as
    | ((dir: string) => unknown)
    | undefined;
}

/**
 * Hand `AGENTS.md` over to the Next.js the install actually brought, and let it have the last word.
 *
 * The text above is the one this release was built against, and the manifest asks for `^16.5.1` —
 * so a project made once a later 16 is out installs a Next.js this scaffolder has never seen. If
 * that release words the block differently, everything written above is last version's wording, and
 * the project's first `next dev` rewrites a file that was committed a minute earlier. Which is
 * the drift this whole change exists to prevent, arriving by the one door the repository's own check
 * cannot watch: it holds this text to the Next.js in *this* checkout, and can say nothing about the
 * one a user will install months from now.
 *
 * So the static text is what a project starts with, and this is what corrects it. `writeAgentFiles`
 * replaces the block in place and leaves everything around it, so a project whose Next.js agrees is
 * not written to at all. Called after the install and before the first commit, so that a correction
 * is in the first commit rather than arriving as a change to it.
 *
 * The same goes for the block the text above does not have. From 16.5 `next dev` keeps a second one
 * in `AGENTS.md`, telling an agent to follow the upgrade reminders Next.js prints, and writes it
 * unless `experimental.agentUpgrade` is `false` — which the default, `'security'`, is not. The
 * text above is held to what `writeAgentFiles` writes into an empty directory, and that is the rules
 * block alone; left there, a 16.5 project's first `next dev` would add the second block to a file
 * committed a minute earlier, which is the same drift by another door. So the installed Next.js
 * writes that one too, with its own `writeAgentUpgradeFiles`, after the rules block as `next dev`
 * does — and both blocks being its own, its first `next dev` finds nothing to change.
 *
 * Unconditionally, because no project this writes turns the block off: the one template's
 * `next.config.ts` sets nothing under `experimental`. A template that set `agentUpgrade: false`
 * would have to skip this, or the first `next dev` would take the block back out. Before 16.5 there
 * is no such writer and no such block, and nothing is asked.
 *
 * Only the dependency mapping installed at `target/node_modules/next` is trusted here. That path
 * may be pnpm's symlink into its store. An absent mapping (including plain Node outside Yarn PnP)
 * keeps the static rules: ancestor module lookup must never execute an unrelated package.
 *
 * Never fatal. `--skip-install` leaves nothing to ask, an older Next.js may not have the module, and
 * a project that starts with this release's wording is a long way from a project with none. The
 * upgrade block least of all: a writer that fails leaves the rules block written, and the block to
 * the first `next dev`, which is where it came from before this wrote it.
 *
 * @returns whether the project's own Next.js was reached and given the last word on the rules block.
 * The upgrade block does not change the answer.
 */
export async function refreshAgentRules(target: string): Promise<boolean> {
  try {
    const nextRoot = await realpath(path.join(target, 'node_modules/next'));
    const manifest: unknown = JSON.parse(
      await readFile(path.join(nextRoot, 'package.json'), 'utf8'),
    );
    if (
      manifest === null ||
      typeof manifest !== 'object' ||
      !('name' in manifest) ||
      manifest.name !== 'next'
    ) {
      return false;
    }
    const entry = await realpath(path.join(nextRoot, 'dist/server/lib/generate-agent-files.js'));
    const relative = path.relative(nextRoot, entry);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
      return false;
    const module = (await import(pathToFileURL(entry).href)) as NextModule;
    const write = writerOf(module, 'writeAgentFiles');
    if (write === undefined) {
      return false;
    }
    // Awaited, though today's writes it synchronously and returns a plain object: a version that
    // returned a promise instead would otherwise have the first commit racing the write, and would
    // reject somewhere no `catch` of this one's could reach.
    await write(target);
    // Absent before 16.5, where there is no upgrade block to write. Awaited for the reason above.
    const writeUpgrade = writerOf(module, 'writeAgentUpgradeFiles');
    if (writeUpgrade !== undefined) {
      try {
        await writeUpgrade(target);
      } catch {
        // The rules block is written, which is the answer this gives; the upgrade block is left to
        // the first `next dev`.
      }
    }
    return true;
  } catch {
    // Nothing resolvable, nothing readable, nothing writable: the files written above stand.
    return false;
  }
}
