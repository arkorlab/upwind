import { pathToFileURL } from 'node:url';

import { resolveFromProject } from '../resolve-from-project.ts';

/**
 * Keep the agent files current, the way `next dev` does: `AGENTS.md`, and before Next.js 16.4 a
 * `CLAUDE.md` beside it.
 *
 * `next dev` keeps managed blocks in them: the agent-rules block, which says that this major is not
 * the Next.js the agent was trained on — the kind of wrong that compiles — and from 16.5 a second
 * one, telling an agent to follow the upgrade reminders Next.js prints. It does that in
 * `startServer`, which a custom server does not go through: without this, a project run by
 * `upwind dev` is one where nobody ever writes them. The same absence, for the same reason, as
 * `config-watch.ts`.
 *
 * None of the work is done here. Every piece is Next.js's own, resolved from the *project's* copy at
 * runtime, so a project gets what its own Next.js would have written — including the decision about
 * what counts as current, and about whether to write at all. From 16.4 that decision is one function
 * per block in `server/lib/app-info-log.js`, `syncAgentRulesForDev` and from 16.5
 * `syncAgentUpgradeForDev`, which `startServer` calls in that order with one switch each out of the
 * config. This calls the same functions, in the same order, with the same switches, and so does what
 * each release does without having to know what that is: 16.4 writes the rules block only for an
 * agent and takes it out when `agentRules` is `false`, 16.5 writes it on every run. Nothing is
 * imported statically: this package depends on `next` for its types, and the copy that matters is
 * never that one.
 *
 * 16.3 has no sync to call. Its `startServer` reads the switch and then calls
 * `ensureAgentRulesForDev`, which is the agent check followed by two pieces of
 * `generate-agent-files`; `keepRulesByHand`, below, puts the same pieces together in the same order,
 * with the switch read last instead of first.
 *
 * Never fatal, and never loud about what it could not find. The floor of `SUPPORTED_NEXT_RANGE` is
 * one of the projects it finds nothing in: 16.2 has neither `generate-agent-files` nor
 * `telemetry/agent-name`, because the feature arrived in 16.3. So a 16.2 project gets a dev server
 * and no agent files, which is what it would get from its own `next dev`, and nothing here says a
 * word about it. The same silence covers a later release that moves them.
 */

/**
 * What Next.js reports having done to each file.
 *
 * Every field optional, because this is a foreign function's return value and the only thing read
 * off it is a line to print. A release that reports something else leaves the files written and the
 * line unsaid, rather than throwing away the work on the way to describing it.
 */
type AgentFileResult = 'created' | 'removed' | 'skipped' | 'unchanged' | 'updated';
interface WriteResult {
  readonly agentsMd?: AgentFileResult;
  readonly claudeMd?: AgentFileResult;
}

/**
 * Both places an export of a CommonJS module of the project's can arrive, for one name.
 *
 * The reason `config-watch.ts` gives: Node's lexer reads the names out of some CommonJS modules and
 * not others, and one whose shape it cannot read arrives with the whole of `module.exports` under
 * `default` instead. Next.js's `dist` defines its exports through getters, which is exactly the
 * shape the lexer is unsure about, so neither way is bet on.
 *
 * Both are returned rather than the first that is there, because `default` is a name a module can
 * have of its own: `next/dist/server/config.js` exports `loadConfig` as its default, and a namespace
 * whose `default` is the `module.exports` object has a `default` that is present, not callable, and
 * hiding the function one level down. What each is worth is the caller's question, below.
 */
async function fromProject(
  projectDir: string,
  specifier: string,
  name: string,
): Promise<readonly unknown[]> {
  const entry = resolveFromProject(projectDir, specifier);
  if (entry === undefined) {
    return [];
  }
  try {
    const module = (await import(pathToFileURL(entry).href)) as Record<string, unknown> & {
      default?: Record<string, unknown>;
    };
    return [module[name], module.default?.[name]];
  } catch {
    return [];
  }
}

/** The first of them that can be called, since one that cannot is not the export being looked for. */
async function functionFromProject<T extends (...args: never[]) => unknown>(
  projectDir: string,
  specifier: string,
  name: string,
): Promise<T | undefined> {
  const found = await fromProject(projectDir, specifier, name);
  return found.find((value) => typeof value === 'function') as T | undefined;
}

/** The same, for a constant. */
async function stringFromProject(
  projectDir: string,
  specifier: string,
  name: string,
): Promise<string | undefined> {
  const found = await fromProject(projectDir, specifier, name);
  return found.find((value) => typeof value === 'string');
}

/** What a function of somebody else's may start returning without telling anyone. */
type Awaitable<T> = PromiseLike<T> | T;

/** Where `startServer` gets its syncs from, 16.4 on. */
const APP_INFO_LOG = 'next/dist/server/lib/app-info-log.js';

/** Where the pieces are, which is all 16.3 has. */
const GENERATE_AGENT_FILES = 'next/dist/server/lib/generate-agent-files.js';

/**
 * One block's sync, as `app-info-log.js` exports it: the project directory and whether the block is
 * switched on, and back what was done to the files — `null` when it was nothing.
 */
type Sync = (dir: string, enabled: boolean) => Awaitable<WriteResult | null | undefined>;

/** The two switches read out of a project's config, and nothing else of it. */
interface ProjectConfig {
  readonly agentRules?: unknown;
  readonly experimental?: { readonly agentUpgrade?: unknown } | null;
}

/**
 * This project's `next.config`, as its own Next.js loads it — or `undefined`, where there is no way
 * to ask.
 *
 * `agentRules: false` and `experimental.agentUpgrade: false` are Next.js's own switches, and a
 * project that set either meant it for `upwind dev` too. `startServer` hands its syncs values out of
 * the config it already loaded, which comes back from `router-server.js` as `initResult`; a custom
 * server keeps that only on a private field, so this loads the config a second time instead — once a
 * run at most, whatever is asked of it — and works the two values out of it the way
 * `router-server.js` does.
 *
 * From 16.4 that is every run, because a sync takes its switch before anything else: a block that is
 * current is still taken out when the switch is off. On 16.3 it is only the run that is about to
 * write (`keepRulesByHand`).
 *
 * A second evaluation is a second answer, and it can differ from the first for any reason the
 * config's own value depends on: the clock, a file written between the two, state the first
 * evaluation left behind. That is what evaluating it twice means, and it is why it is never evaluated
 * more than twice: once by Next.js, once here.
 *
 * The difference upwind itself puts there is one: this is asked *after* `serve.ts` has restored the
 * environment (`adapter.restore()`, `restoreAddress()`), so `NEXT_ADAPTER_PATH` and
 * `UPWIND_DEV_ADDRESS` are set while Next.js reads the config and unset while this does. A config
 * deriving either switch from those is a project saying "not under upwind", and the way to say that
 * and be obeyed is `false` outright — the same switch, read the same by both, and honoured by
 * `next dev` too. Reading it before the restore instead would hold every queued request through a
 * config load.
 */
async function loadProjectConfig(projectDir: string): Promise<ProjectConfig | undefined> {
  type LoadConfig = (
    phase: string,
    dir: string,
    options: { silent: boolean },
  ) => Promise<ProjectConfig>;
  const loadConfig = await functionFromProject<LoadConfig>(
    projectDir,
    'next/dist/server/config.js',
    'default',
  );
  const phase = await stringFromProject(
    projectDir,
    'next/constants.js',
    'PHASE_DEVELOPMENT_SERVER',
  );
  if (loadConfig === undefined || phase === undefined) {
    // Nothing to read the switches out of. Both blocks are what Next.js keeps unless told otherwise,
    // so `undefined` is read as both switches on: it is what happens when there is no way to ask
    // whether they were turned off.
    return undefined;
  }
  try {
    // The config file is evaluated a second time by this, after `prepare()` evaluated it once. It is
    // the same file Next.js just loaded successfully, so what comes back is what Next.js is running.
    return await loadConfig(phase, projectDir, { silent: true });
  } catch {
    // And if this load is the one that fails, it is still the same "no way to ask" as above, and it
    // gets the same answer — rather than the silence that swallowing the whole thing would give.
    return undefined;
  }
}

/** The files Next.js reports having done one of `actions` to. */
function filesWhere(
  result: WriteResult | null | undefined,
  actions: readonly AgentFileResult[],
): string {
  const names: string[] = [];
  if (result?.agentsMd !== undefined && actions.includes(result.agentsMd)) {
    names.push('AGENTS.md');
  }
  if (result?.claudeMd !== undefined && actions.includes(result.claudeMd)) {
    names.push('CLAUDE.md');
  }
  return names.join(' and ');
}

/** What one block says when it has written files, and when it has taken itself out of them. */
interface Lines {
  readonly written: (files: string) => string;
  readonly removed: (files: string) => string;
}

const RULES: Lines = {
  written: (files) =>
    `  ✓ ${files} written for AI coding agents (\`agentRules: false\` in next.config turns it off)`,
  removed: (files) =>
    `  ✓ Agent rules removed from ${files} (\`agentRules\` is \`false\` in next.config)`,
};

const UPGRADE: Lines = {
  written: (files) =>
    `  ✓ Upgrade instructions written to ${files} (\`experimental.agentUpgrade: false\` in next.config turns them off)`,
  removed: (files) =>
    `  ✓ Upgrade instructions removed from ${files} (\`experimental.agentUpgrade\` is \`false\` in next.config)`,
};

/**
 * A line for what was done, the way `startServer` has one: written and removed are said, the rest is
 * not, so a run that changed nothing prints nothing.
 */
function report(result: WriteResult | null | undefined, lines: Lines): void {
  const written = filesWhere(result, ['created', 'updated']);
  if (written !== '') {
    console.log(lines.written(written));
  }
  const removed = filesWhere(result, ['removed']);
  if (removed !== '') {
    console.log(lines.removed(removed));
  }
}

/**
 * One of Next.js's syncs, run on its own: awaited, which is the same whether a release returns a
 * promise or the result itself, and caught, so that one which throws leaves the next its turn.
 */
async function sync(run: Sync, projectDir: string, enabled: boolean, lines: Lines): Promise<void> {
  try {
    report(await run(projectDir, enabled), lines);
  } catch {
    // A checkout nothing may write to, a Next.js whose sync has started throwing: neither is a
    // reason to have failed to start a dev server, nor to skip the block after this one.
  }
}

/**
 * The rules block on a release with no `syncAgentRulesForDev`, which in the supported range is 16.3:
 * what `ensureAgentRulesForDev` does there, with the switch read last.
 *
 * Last, because 16.3 never takes the block out, so the switch only matters to a run that is about to
 * write; reading it first, as 16.3's `startServer` does, would be a config load on every run for an
 * answer that is almost never asked. 16.2, with none of the pieces, ends at the first question.
 */
async function keepRulesByHand(projectDir: string): Promise<void> {
  try {
    // Cheapest first, in the order that ends the ordinary runs soonest. Agent detection is a handful
    // of environment variables and one `access`, and a developer at a keyboard stops there.
    const getAgentName = await functionFromProject<() => Promise<string | null>>(
      projectDir,
      'next/dist/telemetry/agent-name.js',
      'getAgentName',
    );
    if (getAgentName === undefined || (await getAgentName()) === null) {
      return;
    }
    // Both awaited, though Next.js does the two of them synchronously today. A version that turned
    // either into a promise would otherwise be read as its promise: a truthy one from the first,
    // which is every project answered "already current" and never written to, and an object with no
    // `agentsMd` from the second, which is the files written and the line never said.
    const hasCurrentAgentRules = await functionFromProject<(dir: string) => Awaitable<boolean>>(
      projectDir,
      GENERATE_AGENT_FILES,
      'hasCurrentAgentRules',
    );
    const writeAgentFiles = await functionFromProject<
      (dir: string) => Awaitable<WriteResult | undefined>
    >(projectDir, GENERATE_AGENT_FILES, 'writeAgentFiles');
    if (hasCurrentAgentRules === undefined || writeAgentFiles === undefined) {
      return;
    }
    // Two file reads, and the answer for every run after the one that wrote them.
    if (await hasCurrentAgentRules(projectDir)) {
      return;
    }
    if ((await loadProjectConfig(projectDir))?.agentRules === false) {
      return;
    }
    report(await writeAgentFiles(projectDir), RULES);
  } catch {
    // A Next.js that has moved these, a checkout nothing may write to: none of them is a reason to
    // have failed to start a dev server.
  }
}

export async function ensureAgentRules(projectDir: string): Promise<void> {
  try {
    const syncAgentRulesForDev = await functionFromProject<Sync>(
      projectDir,
      APP_INFO_LOG,
      'syncAgentRulesForDev',
    );
    if (syncAgentRulesForDev === undefined) {
      await keepRulesByHand(projectDir);
      return;
    }
    // Absent before 16.5, where there is no upgrade block to keep.
    const syncAgentUpgradeForDev = await functionFromProject<Sync>(
      projectDir,
      APP_INFO_LOG,
      'syncAgentUpgradeForDev',
    );
    const config = await loadProjectConfig(projectDir);
    // `startServer`'s order and `startServer`'s switches: `agentRules !== false`, and
    // `experimental.agentUpgrade !== false` as `router-server.js` works it out — anything but
    // `false`, the default (`'security'`) included, keeps the block. Rules first, so that in a project
    // with no `AGENTS.md` the rules block is the one that opens the file, as it is there.
    await sync(syncAgentRulesForDev, projectDir, config?.agentRules !== false, RULES);
    if (syncAgentUpgradeForDev !== undefined) {
      await sync(
        syncAgentUpgradeForDev,
        projectDir,
        config?.experimental?.agentUpgrade !== false,
        UPGRADE,
      );
    }
  } catch {
    // Never fatal, whatever the reason.
  }
}
