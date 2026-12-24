import path from 'node:path';

import { runsNextHere } from './apps.ts';
import type { ProjectFacts } from './project.ts';
import { fromHere } from './shell.ts';
import { SUPPORTED_NEXT } from './support.ts';
import { MIN_NODE } from './versions.ts';

/**
 * Why there is nothing for upwind to do in a directory, or nothing yet: every reason at once, each
 * with a code a program can go by, whether it is the project's owner who has to decide, and what to
 * run next where one thing follows. None is worked around: no app is chosen of several, and no
 * version is changed.
 */

export type BlockerCode =
  | 'next-unknown'
  | 'next-unsupported'
  | 'node-pin-unsupported'
  | 'not-an-app'
  | 'wrangler-unreadable';

export interface Blocker {
  readonly code: BlockerCode;
  readonly message: string;
  /** Whether the project's owner has to decide something before anything can go on. */
  readonly needsDecision: boolean;
  /** What was found, and what upwind takes in its place. */
  readonly found?: string | undefined;
  readonly supported?: string | undefined;
  /** The apps below, relative to the directory, where it is not one itself. */
  readonly apps?: readonly string[] | undefined;
  /** What to run next, where one command follows: with `npx`, as upwind is not installed yet. */
  readonly next?: string | undefined;
}

/** The command that reads the project, and the version of this CLI a next command names. */
export interface RunCommand {
  readonly command: string;
  readonly version: string;
}

/** How many apps a message names; the report lists them all. */
const NAMED_APPS = 10;

/** The directory is no Next.js app: which are, below it, where any is. */
function notAnApp(projectDir: string, facts: ProjectFacts, run: RunCommand): Blocker {
  const apps = facts.workspaceApps;
  let what = 'this package.json declares no Next.js';
  if (facts.packageJson === undefined) {
    what = 'there is no package.json here that can be read';
  } else if (facts.workspaceRoot === '.') {
    what =
      facts.next.declared === undefined
        ? 'this is the root of a workspace, which declares no Next.js of its own'
        : 'this is the root of a workspace, which has Next.js for the apps below it and is none itself';
  }
  const common = { code: 'not-an-app', found: undefined, apps } as const;
  const commands = apps.map((app) => `${run.command} ${fromHere(path.join(projectDir, app))}`);
  const named = commands.map((command) => `\`upwind ${command}\``);
  const [only] = named;
  if (only === undefined) {
    return {
      ...common,
      message: `${what}, and there is no Next.js app below it: name the app's own directory`,
      needsDecision: true,
    };
  }
  if (named.length === 1) {
    return {
      ...common,
      message: `${what}; run it in the app instead: ${only}`,
      needsDecision: false,
      next: `npx upwind@${run.version} ${commands[0] ?? run.command}`,
    };
  }
  const listed = named.slice(0, NAMED_APPS);
  if (named.length > NAMED_APPS) {
    listed.push(`and ${String(named.length - NAMED_APPS)} more`);
  }
  return {
    ...common,
    message: `${what}, and there are ${String(named.length)} Next.js apps below it: choose one — ${listed.join(', ')}`,
    needsDecision: true,
  };
}

/**
 * Whether the directory is an app: it declares Next.js and is no workspace's root that does so for
 * the apps below it, or it has Next.js from above and is more than a package that finds it there —
 * it has a config for it, or a script that runs it.
 */
function isApp(facts: ProjectFacts): boolean {
  const { next, nextConfig, packageJson, scripts, workspaceApps, workspaceRoot } = facts;
  const fromAbove =
    workspaceRoot !== '.' &&
    next.installed !== undefined &&
    (nextConfig !== undefined || runsNextHere(scripts));
  const own = next.declared !== undefined && workspaceApps.length === 0;
  return packageJson !== undefined && (own || fromAbove);
}

/** Every reason `upwind <command>` stops at the directory; none where it is an app upwind can build. */
export function blockersOf(
  projectDir: string,
  facts: ProjectFacts,
  given: RunCommand & { readonly wrangler?: string | undefined },
): Blocker[] {
  if (!isApp(facts)) {
    return [notAnApp(projectDir, facts, given)];
  }
  const blockers: Blocker[] = [];
  const { next, node } = facts;
  if (next.support !== 'supported') {
    const unsupported = next.support === 'unsupported';
    blockers.push({
      code: unsupported ? 'next-unsupported' : 'next-unknown',
      message: next.note,
      needsDecision: unsupported,
      found: next.installed ?? next.locked?.version ?? next.catalog ?? next.declared,
      supported: SUPPORTED_NEXT,
    });
  }
  if (node.support === 'unsupported') {
    blockers.push({
      code: 'node-pin-unsupported',
      message: node.note,
      needsDecision: true,
      found: node.asked.map(({ where, range }) => `${where} ${range}`).join(', '),
      supported: `${String(MIN_NODE[0])}.${String(MIN_NODE[1])} and later`,
    });
  }
  if (given.wrangler !== undefined) {
    blockers.push({
      code: 'wrangler-unreadable',
      message: given.wrangler,
      needsDecision: false,
    });
  }
  return blockers;
}
