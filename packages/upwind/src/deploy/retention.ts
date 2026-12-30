import { compareCodeUnits } from '@stayingupwind/core/util';
import type { RetireScopeInput, RetireScopeResult } from '@stayingupwind/host/cache';
import type { DeploymentStanding } from '@stayingupwind/workflow/protocol';

import {
  type AccountScope,
  deleteScript,
  listDeployments,
  type ScriptSummary,
  type WorkerDeployment,
} from './cloudflare/workers.ts';
import { foreignWorkers } from './foreign-workers.ts';
import {
  type EdgeHistory,
  functionsRemain,
  pointerOf,
  readHistory,
  scriptsOf,
  wayBackOrder,
} from './history.ts';
import { deploymentOfScript, isWorkflowScript, type ProjectNames } from './names.ts';
import { NO_WORLD, type WorkflowWorld } from './workflow-world.ts';

/**
 * The deployments a project keeps, and the Functions of the rest deleted (P11): run after a
 * deployment is made live, while the deploy agent still answers, so that each deleted deployment's
 * scope of the runtime cache is retired as well.
 *
 * Kept: every deployment the edge's deployment holds, the one this run made, and the first `keep`
 * others a rollback could still go back to, in the order a rollback tries them (`wayBackOrder`):
 * those the edge served most recently, then the newest deployed — each with an edge version a
 * deployment of the edge can choose, and all its Functions there. Every other deployment loses its cache scope,
 * and then its Functions. The scope goes first: retiring one is done once however often it is
 * asked, so a run stopped before the Functions went finds them still there, and does both again.
 *
 * Before each, the edge's deployment is read again. A rollback or another deploy may have moved it
 * since this cleanup began — one deploy or rollback of a project runs at a time, but nothing on the
 * account enforces it — and where it has, the cleanup stops: nothing a version the edge's deployment
 * now holds names is ever deleted, nor anything more on the strength of an old reading.
 *
 * The agent retires only the scopes the run named when it uploaded it (`lettable`), before any of
 * this is decided: every deployment with Functions there, less those that were sure to stay. One to
 * be let go of that was live when the run began — with some of its Functions gone, say — is left as
 * it is, and is the next run's.
 *
 * A deployment whose pointer this version cannot read, as a newer one may write, is left as it is
 * too, beside the `keep` others and whatever that is: whether its Functions are all there, and
 * whether they are what the edge sends its requests to, is for a version that reads it to say.
 *
 * Functions no edge version names — a run stopped after it uploaded them and before it uploaded the
 * edge's version — are deleted as well, once they are an hour old: a run that is still going has
 * its own, and they are younger than that. Their names are all that says they are the project's, so
 * each is asked whether a deploy uploaded it (`foreignWorkers`), and one that no deploy did stays.
 *
 * A run of a workflow goes on with the code it began with, however long it sleeps. So a deployment
 * that still has runs to finish loses only the Functions that serve visitors: its workflow Function
 * stays, with the cache scope that Function reads, and the World lets nobody else start a run on it
 * (`workflow-world.ts`). Each deploy after asks again, and deletes the Function once the last run has
 * ended — after the dispatcher has let go of it, so that nothing is bound to a Worker that is gone.
 *
 * The deployments' files stay in the bucket, and their artifacts in the namespace. Neither is
 * deleted here: what one deployment's pages ask for may be another's too.
 */

/** How old Functions no edge version names have to be before they are taken for a stopped run's. */
const ORPHAN_AGE_MS = 3_600_000;

export interface RetentionInput {
  readonly scope: AccountScope;
  readonly names: ProjectNames;
  /** How many deployments beside the live ones are kept to roll back to. */
  readonly keep: number;
  /** The deployment the run made live, kept whatever else is. */
  readonly deploymentId: string;
  /** The runtime cache's control, through the deploy agent. */
  readonly cache: { retireScope(input: RetireScopeInput): Promise<RetireScopeResult> };
  /** The deployments the agent was uploaded to let go of (`lettable`). */
  readonly lettable: Pick<ReadonlySet<string>, 'has'>;
  /** The World of the project's workflows. */
  readonly world: Pick<WorkflowWorld, 'dispatchTo' | 'retire'>;
  readonly now?: (() => number) | undefined;
}

/** A deployment that is kept for the runs it has to finish, and for nothing else. */
export interface UnfinishedDeployment {
  readonly deploymentId: string;
  readonly runs: number;
}

export interface Retention {
  /** The deployments kept, the live ones first. */
  readonly kept: readonly string[];
  /** The deployments whose Functions were deleted. */
  readonly deleted: readonly string[];
  /** The deployments to be deleted that this run may not retire, left to the next. */
  readonly left: readonly string[];
  /** The deployments left as they are, beside those kept: this version cannot read their pointer. */
  readonly unread: readonly string[];
  /** Function Workers deleted that no edge version named. */
  readonly orphans: readonly string[];
  /** The deployments whose workflow Function was kept, for runs that have not ended. */
  readonly unfinished: readonly UnfinishedDeployment[];
}

/**
 * The deployments a run may let go of, of those with Functions on the account as it begins: all but
 * the ones it is sure to keep.
 */
export function lettable(
  names: ProjectNames,
  scripts: readonly string[],
  staying: readonly (string | undefined)[],
): ReadonlySet<string> {
  const deployments = new Set<string>();
  for (const script of scripts) {
    const deploymentId = deploymentOfScript(names.project, script);
    if (deploymentId !== undefined && !staying.includes(deploymentId)) {
      deployments.add(deploymentId);
    }
  }
  return deployments;
}

/** Every Function Worker the edge's deployment sends requests to, by each version it holds. */
async function heldScripts(
  scope: AccountScope,
  names: ProjectNames,
  deployment: WorkerDeployment | undefined,
): Promise<ReadonlySet<string>> {
  const held = new Set<string>();
  const shares = deployment?.versions;
  if (shares === undefined) {
    return held;
  }
  for (const share of shares) {
    const pointer = await pointerOf(scope, names.edge, share.version_id);
    if (pointer === undefined) {
      throw new Error(
        `${names.edge}'s version ${share.version_id} has no pointer this run can read, so nothing was cleaned up`,
      );
    }
    for (const script of scriptsOf(pointer)) {
      held.add(script);
    }
  }
  return held;
}

/** Which deployments stay, which lose their Functions, and which this version knows nothing of. */
async function sorted(
  input: RetentionInput,
  history: EdgeHistory,
): Promise<{ readonly kept: string[]; readonly doomed: string[]; readonly unread: string[] }> {
  const kept = [
    ...new Set([
      ...history.deployments
        .filter((record) => record.share !== undefined)
        .map((record) => record.deploymentId),
      input.deploymentId,
    ]),
  ];
  const doomed: string[] = [];
  const unread: string[] = [];
  let room = input.keep;
  for (const record of history.deployments.toSorted(wayBackOrder)) {
    const { deploymentId } = record;
    if (kept.includes(deploymentId) || !history.functions.has(deploymentId)) {
      continue;
    }
    if (!record.reachable) {
      doomed.push(deploymentId);
      continue;
    }
    const pointer = await pointerOf(input.scope, input.names.edge, record.versionId);
    if (pointer === undefined) {
      unread.push(deploymentId);
    } else if (room > 0 && functionsRemain(history, pointer)) {
      kept.push(deploymentId);
      room -= 1;
    } else {
      doomed.push(deploymentId);
    }
  }
  return { kept, doomed, unread };
}

/** Function Workers no edge version names, an hour old and more, by their deployment. */
function orphansOf(
  input: RetentionInput,
  history: EdgeHistory,
): Map<string, readonly ScriptSummary[]> {
  const now = (input.now ?? Date.now)();
  const tagged = new Set(history.deployments.map((record) => record.deploymentId));
  const orphans = new Map<string, readonly ScriptSummary[]>();
  for (const [deploymentId, scripts] of history.functions) {
    const old = scripts.every((script) => {
      const created = script.created_on === undefined ? NaN : Date.parse(script.created_on);
      return now - created >= ORPHAN_AGE_MS;
    });
    if (old && !tagged.has(deploymentId) && input.lettable.has(deploymentId)) {
      orphans.set(deploymentId, scripts);
    }
  }
  return orphans;
}

/** A deployment's shares, as one string: the same shares are the same string. */
function sharesOf(deployment: WorkerDeployment): string {
  return deployment.versions
    .map((share) => `${share.version_id}=${String(share.percentage)}`)
    .toSorted(compareCodeUnits)
    .join(',');
}

/** Whether the edge's deployment is the one a cleanup began from. */
function unmoved(now: WorkerDeployment | undefined, began: WorkerDeployment | undefined): boolean {
  if (now === undefined || began === undefined) {
    return now === began;
  }
  return now.id === began.id && sharesOf(now) === sharesOf(began);
}

/**
 * The edge's deployment read again, just before a deployment loses something: the cleanup stops
 * where it moved since it began, and where a version it holds names any of these Functions.
 */
async function guard(
  input: RetentionInput,
  began: WorkerDeployment | undefined,
  deploymentId: string,
  scripts: readonly ScriptSummary[],
): Promise<void> {
  const { scope, names } = input;
  const [now] = (await listDeployments(scope, names.edge)) ?? [];
  if (!unmoved(now, began)) {
    throw new Error(
      `${names.edge}'s deployment changed while this run cleaned up, so nothing more was deleted`,
    );
  }
  const held = await heldScripts(scope, names, now);
  const live = scripts.filter((script) => held.has(script.id));
  if (live.length > 0) {
    throw new Error(
      `${live.map((script) => script.id).join(', ')} of ${deploymentId} is still sent requests by the edge, so nothing more was cleaned up`,
    );
  }
}

/** Whether the Function has workflows to run, rather than visitors to serve. */
function runsWorkflows(input: RetentionInput, script: ScriptSummary): boolean {
  return isWorkflowScript(input.names.project, script.id);
}

/** What the World says of a deployment's runs; nothing to finish, for one with no workflow Function. */
async function standingOf(
  input: RetentionInput,
  deploymentId: string,
  scripts: readonly ScriptSummary[],
): Promise<DeploymentStanding> {
  const world = scripts.some((script) => runsWorkflows(input, script)) ? input.world : NO_WORLD;
  return world.retire(deploymentId);
}

/** A deployment to take down, by the Functions of it that are the project's. */
interface Leaving {
  readonly deploymentId: string;
  readonly scripts: readonly ScriptSummary[];
  /** Whether a version of the edge names it; one that none does was left by a run that stopped. */
  readonly named: boolean;
}

/** The deployments this run takes down: those past the ones kept, and what stopped runs left. */
async function leavingOf(
  input: RetentionInput,
  history: EdgeHistory,
  doomed: readonly string[],
): Promise<readonly Leaving[]> {
  const leaving: Leaving[] = [];
  for (const deploymentId of doomed) {
    if (input.lettable.has(deploymentId)) {
      const scripts = history.functions.get(deploymentId) ?? [];
      leaving.push({ deploymentId, scripts, named: true });
    }
  }
  for (const [deploymentId, scripts] of orphansOf(input, history)) {
    const foreign = await foreignWorkers(
      input.scope,
      scripts.map((script) => script.id),
    );
    const own = scripts.filter((script) => !foreign.includes(script.id));
    if (own.length > 0) {
      leaving.push({ deploymentId, scripts: own, named: false });
    }
  }
  return leaving;
}

/**
 * Take a deployment down, each step after a look: its cache scope retired, and then the Functions
 * that serve visitors deleted. Its workflow Function is left for once the dispatcher has let go of
 * it — or, with its cache scope, until the runs it has to finish have ended, which the answer says.
 */
async function remove(
  input: RetentionInput,
  began: WorkerDeployment | undefined,
  deploymentId: string,
  scripts: readonly ScriptSummary[],
): Promise<DeploymentStanding> {
  await guard(input, began, deploymentId, scripts);
  const standing = await standingOf(input, deploymentId, scripts);
  if (standing.retired) {
    await input.cache.retireScope({ scopeId: deploymentId, reason: 'upwind deploy retention' });
  }
  await guard(input, began, deploymentId, scripts);
  for (const script of scripts) {
    if (!runsWorkflows(input, script)) {
      await deleteScript(input.scope, script.id, { force: true });
    }
  }
  return standing;
}

/** Delete workflow Functions whose deployments have no run left, once nothing is bound to them. */
async function deleteDrained(
  input: RetentionInput,
  history: EdgeHistory,
  drained: readonly ScriptSummary[],
): Promise<void> {
  if (drained.length === 0) {
    return;
  }
  const left = [...history.functions.values()].flat().filter((script) => !drained.includes(script));
  await input.world.dispatchTo(left.map((script) => script.id));
  for (const script of drained) {
    await deleteScript(input.scope, script.id, { force: true });
  }
}

/** Keep what a project keeps, and delete the Functions of the rest. */
export async function retainDeployments(input: RetentionInput): Promise<Retention> {
  const history = await readHistory(input.scope, input.names);
  const began = history.current;
  const { kept, doomed, unread } = await sorted(input, history);
  const deleted: string[] = [];
  const orphans: string[] = [];
  const unfinished: UnfinishedDeployment[] = [];
  const drained: ScriptSummary[] = [];
  const leaving = await leavingOf(input, history, doomed);
  for (const { deploymentId, scripts, named } of leaving) {
    const { retired, unfinishedRuns } = await remove(input, began, deploymentId, scripts);
    const workflow = scripts.filter((script) => runsWorkflows(input, script));
    const gone = retired ? scripts : scripts.filter((script) => !workflow.includes(script));
    if (retired) {
      drained.push(...workflow);
    } else {
      unfinished.push({ deploymentId, runs: unfinishedRuns });
    }
    if (!named) {
      orphans.push(...gone.map((script) => script.id));
    } else if (gone.length > 0) {
      deleted.push(deploymentId);
    }
  }
  await deleteDrained(input, history, drained);
  const left = doomed.filter((deploymentId) => !input.lettable.has(deploymentId));
  return { kept, deleted, left, unread, orphans, unfinished };
}
