import { type Blocker, blockersOf, type RunCommand } from './blockers.ts';
import { type EditPlan, planEdits } from './edits.ts';
import { lineDiff } from './line-diff.ts';
import { pnpmBuildsStep } from './pnpm.ts';
import type { ProjectFacts } from './project.ts';
import { remaining } from './steps.ts';
import { readWrangler, type WranglerReport } from './wrangler.ts';

/** What a migration of the project would be, read of its files alone: nothing here writes or runs. */
export interface MigrationPlan {
  /** Why there is none, every reason at once; the rest is then empty. */
  readonly blockers: readonly Blocker[];
  readonly wrangler: WranglerReport | undefined;
  readonly plan: EditPlan;
  /** The steps left to the person, in order. */
  readonly left: readonly string[];
}

/** The plan for the project, or what stops it; for the command that asks, at this CLI's version. */
export async function readPlan(
  projectDir: string,
  facts: ProjectFacts,
  run: RunCommand,
): Promise<MigrationPlan> {
  const { openNext } = facts;
  const read =
    facts.buildDirectoryIssue === undefined
      ? await readWrangler(
          projectDir,
          openNext.dependency || openNext.config !== undefined,
          facts.buildDirectory,
        )
      : undefined;
  const unread = read !== undefined && 'why' in read ? read.why : undefined;
  const wrangler = read !== undefined && 'report' in read ? read.report : undefined;
  const blockers = blockersOf(projectDir, facts, { ...run, wrangler: unread });
  if (blockers.length > 0) {
    return { blockers, wrangler: undefined, plan: { edits: [], manual: [] }, left: [] };
  }
  const plan = planEdits(facts, run.version);
  // Answered before the install the next steps start with: pnpm 11 and later stop it otherwise.
  const builds = await pnpmBuildsStep(projectDir, facts);
  const left = [
    ...(builds === undefined ? [] : [builds]),
    ...remaining(facts, plan, wrangler, run.version),
  ];
  return { blockers, wrangler, plan, left };
}

/** Each edit as a report has it. */
export function changesOf(plan: EditPlan): {
  readonly file: string;
  readonly created: boolean;
  readonly what: readonly string[];
  readonly diff: readonly string[];
}[] {
  return plan.edits.map((edit) => {
    return {
      file: edit.file,
      created: edit.before === undefined,
      what: edit.what,
      diff: lineDiff(edit.before, edit.after),
    };
  });
}
