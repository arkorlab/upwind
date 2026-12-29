import { appFunctions } from '@stayingupwind/core/bundle';
import { WORKFLOW_NAMESPACE_CLASSES } from '@stayingupwind/workflow/protocol';

import { type JsonValue, toJson } from '../output.ts';
import type { AccountView, LiveShare } from './account.ts';
import type { DeploySettings } from './config.ts';
import { NO_CREDENTIALS } from './credentials.ts';
import { cronTableOf, triggersOf } from './crons.ts';
import { type BindingCheck, describeBinding } from './existing-bindings.ts';
import { deploymentOfScript, isWorkflowScript, projectNames } from './names.ts';
import { MAX_ACCOUNT_WORKERS, type Preflight } from './preflight.ts';
import { projectLockBucket } from './project-lock.ts';
import { worldWorkers } from './workflow-world.ts';

/**
 * What a deploy would do, said before it does any of it — `upwind deploy --dry-run`'s whole answer,
 * and the first thing a deploy prints.
 *
 * It keeps apart what a person deploying for the first time takes for one number: the project's own
 * Workers, made once and shared by every deployment; this deployment's Functions, new Workers each
 * time; the earlier deployments kept to roll back to, which keep theirs; and the most the project
 * holds at a switch, while the old and the new are both there. What it says it reads from the plan
 * and, where there is a token, the account as it is: where the account was not read, a count that
 * depends on it is said to be an estimate, and how it would differ is said too. It names no price
 * and no plan's allowance it has not checked: the only limits it gives are those a deploy holds
 * itself to, and says so.
 */

const MIB = 1_048_576;

function line(text: string): void {
  console.log(`  ${text}`);
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

function workers(count: number): string {
  return `${String(count)} ${plural(count, 'Worker', 'Workers')}`;
}

/** Where the deployment would be reached, as far as the account says. */
export function reachedAt(settings: DeploySettings, account: AccountView | undefined): string[] {
  const edge = projectNames(settings.project).edge;
  const reached: string[] = [];
  if (settings.workersDev) {
    const subdomain = account?.subdomain;
    reached.push(
      subdomain === undefined
        ? `${edge} on workers.dev`
        : `https://${edge}.${subdomain}.workers.dev`,
    );
  }
  for (const hostname of settings.hostnames) {
    reached.push(`https://${hostname}`);
  }
  return reached;
}

/** How many Workers the account would hold, counted two ways (`workersOf`). */
interface WorkerCount {
  /** The account's Workers other than the project's. */
  readonly others: number;
  /**
   * What this deploy holds at its peak: every Worker on the account now, the project's among them,
   * with the new build's Functions and whatever of the project's own Workers is not there yet. The
   * deployments kept now keep their Functions until the new one is live, however many each has.
   */
  readonly peak: number;
  /**
   * What a deploy of this build's size holds at most, once older deployments are down to `keep`: with
   * the workflow Functions left of deployments that are gone but for the runs they have to finish.
   */
  readonly steady: number;
  /** The Workers this deploy would make: its Functions, and the project's own not there yet. */
  readonly added: readonly string[];
}

/**
 * The project's own Workers, shared by every deployment, by name: those its workflows run on among
 * them for a build that has any, and for a project that has had some, which keeps them.
 */
function ownWorkers(
  plan: Preflight,
  settings: DeploySettings,
  account: AccountView | undefined,
): string[] {
  const names = projectNames(settings.project);
  const world = worldWorkers(names).filter(
    (name) => plan.bundle.workflow !== undefined || account?.projectWorkers.includes(name) === true,
  );
  return [names.edge, names.cache, names.cacheRead, names.prefetch, names.agent, ...world];
}

/** The deployments, on the account now, that are gone but for the workflow Function of their runs. */
function leftForRuns(settings: DeploySettings, account: AccountView): number {
  const { project } = settings;
  const workflow = account.projectWorkers.filter((name) => isWorkflowScript(project, name));
  const privateWorkers = new Set(workflow);
  const serving = new Set(
    account.projectWorkers
      .filter((name) => !privateWorkers.has(name))
      .map((name) => deploymentOfScript(project, name)),
  );
  return workflow.filter((name) => !serving.has(deploymentOfScript(project, name))).length;
}

export function workersOf(
  plan: Preflight,
  settings: DeploySettings,
  account: AccountView,
): WorkerCount {
  const present = new Set(account.projectWorkers);
  // A Worker already there is counted once: a run of a deployment stopped part way has some of its
  // Functions on the account, and the project's own Workers are there after its first deploy.
  const own = ownWorkers(plan, settings, account);
  const added = [...plan.functions.map((script) => script.scriptName), ...own].filter(
    (name) => !present.has(name),
  );
  const others = account.workers - account.projectWorkers.length;
  // What the plan counts of the project's own is what this build needs; it may keep more (`ownWorkers`).
  const kept = own.length - ownWorkers(plan, settings, undefined).length;
  return {
    others,
    peak: account.workers + added.length,
    steady: others + plan.projectedWorkers + kept + leftForRuns(settings, account),
    added,
  };
}

/**
 * What the account cannot take: more Workers than it may hold, at this deploy's peak or once a
 * deploy of this size has cleaned up. More than the project's alone would hold is the plan's problem
 * already (`preflight`).
 */
export function capacityProblems(
  plan: Preflight,
  settings: DeploySettings,
  account: AccountView,
): string[] {
  const { others, peak, steady } = workersOf(plan, settings, account);
  const problems: string[] = [];
  if (peak > MAX_ACCOUNT_WORKERS) {
    problems.push(
      `the account holds ${account.workers} Workers, ${account.projectWorkers.length} of them this project's, and this deploy would bring it to ${peak} before it cleans any up, over the ${MAX_ACCOUNT_WORKERS} an account on Workers Paid may: the deployments kept now keep their Functions until the new one is live; delete Workers the account no longer needs`,
    );
  }
  if (plan.projectedWorkers <= MAX_ACCOUNT_WORKERS && steady > MAX_ACCOUNT_WORKERS) {
    problems.push(
      `the account holds ${others} Workers besides this project's, and with this project's at most it would hold ${steady}, over the ${MAX_ACCOUNT_WORKERS} an account on Workers Paid may; lower deploy.keep or --keep, or delete Workers the account no longer needs`,
    );
  }
  return problems;
}

/** The KV namespaces and buckets a deploy makes for itself, by name, beside the application's. */
function ownStorage(settings: DeploySettings): {
  readonly kv: readonly string[];
  readonly r2: readonly string[];
} {
  const names = projectNames(settings.project);
  return {
    kv: [names.edgeStateTitle, names.cacheStateTitle],
    r2: [names.artifactsBucket],
  };
}

/** Which of upwind's own stores the account holds already; nothing where it was not read. */
function ownStorageThere(settings: DeploySettings, account: AccountView): Set<string> {
  const names = projectNames(settings.project);
  const there = new Set<string>();
  if (account.edgeState.length > 0) {
    there.add(names.edgeStateTitle);
  }
  if (account.cacheState.length > 0) {
    there.add(names.cacheStateTitle);
  }
  if (account.bucket !== undefined) {
    there.add(names.artifactsBucket);
  }
  return there;
}

/** The versions the edge gives any traffic to; one that is only being checked has none. */
function liveNow(account: AccountView): readonly LiveShare[] {
  return account.live?.versions.filter((share) => share.percentage > 0) ?? [];
}

/** What the plan says, as a `--json` result carries it. */
export function planJson(input: {
  readonly plan: Preflight;
  readonly settings: DeploySettings;
  readonly secrets: ReadonlyMap<string, string>;
  readonly account: AccountView | undefined;
  readonly bound?: BindingCheck | undefined;
}): JsonValue {
  const { plan, settings, account } = input;
  const counted = account === undefined ? undefined : workersOf(plan, settings, account);
  const storage = ownStorage(settings);
  const own = ownWorkers(plan, settings, account);
  return {
    project: settings.project,
    package: settings.packageName,
    deploymentId: plan.bundle.deploymentId,
    accountRead: account !== undefined,
    // What this deploy would replace, and whose; `null` where the account does not say whose.
    ...(account !== undefined && {
      live: toJson(liveNow(account)),
      lastDeployedBy: account.owner?.package ?? null,
    }),
    functions: plan.functions.map((script) => {
      const { name, scriptName: worker, bytes } = script;
      return { name, worker, bytes };
    }),
    projectWorkers: own,
    keep: settings.keep,
    workers: {
      // Where the account was not read, what a first deploy and a later one would make.
      create:
        counted === undefined
          ? {
              estimate: true,
              first: own.length + plan.functions.length,
              later: plan.functions.length,
            }
          : { estimate: false, count: counted.added.length, names: [...counted.added] },
      projectNow: account?.projectWorkers.length,
      projectAtMost: plan.projectedWorkers,
      accountAtPeak: counted?.peak,
      accountLimit: MAX_ACCOUNT_WORKERS,
    },
    storage: {
      upwind: { kv: [...storage.kv], r2: [...storage.r2] },
      application: settings.storage.map((binding) => ({ name: binding.name, kind: binding.kind })),
    },
    secrets: [...input.secrets.keys()],
    bindings: settings.bindings.map((binding) => {
      return {
        ...binding,
        checked: bindingState(binding, input.bound),
      };
    }),
    ...(plan.bundle.workflow !== undefined && {
      workflows: {
        sdk: plan.bundle.workflow.sdk,
        workers: [...worldWorkers(projectNames(settings.project))],
        durableObjects: Object.values(WORKFLOW_NAMESPACE_CLASSES),
      },
    }),
    cronJobs: plan.bundle.crons?.length ?? 0,
    images: settings.images,
    reachedAt: reachedAt(settings, account),
    ...(plan.ownedDurableObjects !== undefined && {
      ownedDurableObjects: toJson({ ...plan.ownedDurableObjects, deploySupported: false }),
    }),
  };
}

function describeWorkers(
  plan: Preflight,
  settings: DeploySettings,
  account: AccountView | undefined,
): void {
  const functions = plan.functions.length;
  const kept = plural(settings.keep, 'deployment', 'deployments');
  const split = appFunctions(plan.bundle).length;
  if (functions === 0) {
    line('this deployment: no Function — the build is served from its files alone');
  } else if (split > 1) {
    // One to a line, with its size: there may be thirty, and the size is what they are several for.
    line(
      `this deployment: ${workers(functions)} of its own, its routes split across ${String(split)}`,
    );
    for (const { name, scriptName, bytes } of plan.functions) {
      line(`  ${name} as ${scriptName}, ${(bytes / MIB).toFixed(1)} MiB`);
    }
  } else {
    const each = plan.functions.map((script) => `${script.name} as ${script.scriptName}`);
    line(`this deployment: ${workers(functions)} of its own — ${each.join(', ')}`);
  }
  const own = ownWorkers(plan, settings, account);
  const world =
    plan.bundle.workflow === undefined ? [] : worldWorkers(projectNames(settings.project));
  line(`shared by every deployment: ${own.join(', ')}`);
  if (account === undefined) {
    const more =
      world.length === 0 ? '' : `, with ${world.join(' and ')} on the first that has workflows`;
    line(
      `to create (an estimate, the account was not read): ${workers(own.length + functions)} on the project's first deploy, ${workers(functions)} on a later one${more}`,
    );
  } else {
    const { added, peak } = workersOf(plan, settings, account);
    line(
      added.length === 0
        ? 'to create: nothing, every Worker is there already'
        : `to create: ${workers(added.length)} — ${added.join(', ')}`,
    );
    line(
      `at the switch: ${workers(account.projectWorkers.length + added.length)} for this project, ${String(peak)} on the account, while the live deployment keeps its Functions`,
    );
  }
  line(
    `kept to roll back to: ${String(settings.keep)} earlier ${kept}, each with its Functions; with them, this project holds at most ${workers(plan.projectedWorkers)} (${String(MAX_ACCOUNT_WORKERS)} is the most a deploy lets an account hold)`,
  );
}

/** What the build's workflows run on, what keeps their runs, and what each deployment owes them. */
function describeWorkflows(plan: Preflight, settings: DeploySettings): void {
  const { workflow } = plan.bundle;
  if (workflow === undefined) {
    return;
  }
  const names = projectNames(settings.project);
  const classes = Object.values(WORKFLOW_NAMESPACE_CLASSES);
  line(
    `workflows: the Workflow SDK ${workflow.sdk}, its runs kept in ${names.workflow}, in Durable Objects of its ${String(classes.length)} classes (${classes.join(', ')}), across deployments until \`upwind destroy\`; a run finishes on the deployment it began on, which keeps its workflow Function for it past deploy.keep`,
  );
}

/** Whether a binding was found on the account, missing, or not checked. */
function bindingState(
  binding: DeploySettings['bindings'][number],
  bound: BindingCheck | undefined,
): string {
  if (bound === undefined) {
    return 'not checked';
  }
  const described = describeBinding(binding);
  if (bound.found.includes(described)) {
    return 'found';
  }
  return bound.unchecked.includes(described) ? 'not checked' : 'missing';
}

function describeBindings(settings: DeploySettings, bound: BindingCheck | undefined): void {
  if (settings.bindings.length === 0) {
    return;
  }
  const each = settings.bindings.map(
    (binding) => `${describeBinding(binding)} — ${bindingState(binding, bound)}`,
  );
  line(
    `deploy.bindings, bound to every Function and never made, changed or deleted by upwind: ${each.join('; ')}`,
  );
}

function describeStorage(settings: DeploySettings, account: AccountView | undefined): void {
  const own = ownStorage(settings);
  const there = account === undefined ? undefined : ownStorageThere(settings, account);
  const mark = (name: string): string => {
    if (there === undefined) {
      return name;
    }
    return there.has(name) ? `${name} (there)` : `${name} (to create)`;
  };
  line(
    `upwind's own storage: KV ${own.kv.map((name) => mark(name)).join(', ')}; R2 ${own.r2.map((name) => mark(name)).join(', ')}; the R2 bucket ${projectLockBucket(projectNames(settings.project))} only while a deploy runs`,
  );
  if (settings.storage.length > 0) {
    const storage = settings.storage.map((binding) => `${binding.name} (${binding.kind})`);
    line(
      `deploy.storage: ${storage.join(', ')} — made on the first deploy that names it, then found again`,
    );
  }
}

function describeAccount(plan: Preflight, settings: DeploySettings, account: AccountView): void {
  const { peak, steady } = workersOf(plan, settings, account);
  line(
    `account ${account.accountId}: ${account.workers} Workers, ${account.projectWorkers.length} of them this project's; with this project's at most, ${Math.max(peak, steady)} of ${MAX_ACCOUNT_WORKERS}`,
  );
  // Which deployment, by its id: what is live is what this deploy replaces, and a person whose
  // package shares its name with another's sees there that something of the project is.
  const live = liveNow(account).map((share) => {
    const version = `version ${share.versionId} at ${String(share.percentage)}%`;
    return share.deploymentId === undefined
      ? `${version}, which no upwind deploy tagged`
      : `${share.deploymentId} (${version})`;
  });
  line(
    live.length === 0
      ? 'live: nothing yet; this would be the first deployment'
      : `live: ${live.join('; ')}`,
  );
  if (account.takenOver !== undefined) {
    line(account.takenOver);
  }
}

/** Print the plan: what this deployment would make, keep and reach. */
export function describePlan(input: {
  readonly plan: Preflight;
  readonly settings: DeploySettings;
  readonly secrets: ReadonlyMap<string, string>;
  readonly account: AccountView | undefined;
  readonly accountNotRead?: string | undefined;
  readonly bound?: BindingCheck | undefined;
}): void {
  const { plan, settings, secrets, account } = input;
  console.log(`upwind: ${settings.project}, deployment ${plan.bundle.deploymentId}`);
  describeWorkers(plan, settings, account);
  describeWorkflows(plan, settings);
  describeStorage(settings, account);
  describeBindings(settings, input.bound);
  if (plan.ownedDurableObjects !== undefined) {
    line('owned Durable Objects (preview only; normal deploy still refuses these classes):');
    for (const object of plan.ownedDurableObjects.objects) {
      line(
        `  ${object.binding}: ${object.sourceClass} -> ${object.ownerWorker}/${object.classExport}`,
      );
      line(
        '    SQLite initialization only if absent and verified in a later deploy implementation',
      );
    }
    line(
      '  owner and migration state were not verified; these proposed Workers are not in the counts above',
    );
  }
  if (secrets.size > 0) {
    // Names only: a plan is printed to logs, and a secret's value is never anyone's to read there.
    line(`secrets: ${[...secrets.keys()].join(', ')}`);
  }
  if (settings.images) {
    line('images: Cloudflare Images, bound to the edge for next/image');
  }
  const crons = plan.bundle.crons ?? [];
  if (crons.length > 0) {
    const triggers = triggersOf(cronTableOf(crons)).length;
    line(
      `cron jobs: ${crons.length}, on ${triggers} Cron ${plural(triggers, 'Trigger', 'Triggers')} of ${projectNames(settings.project).edge}; an account holds 5 on Workers Free, 1,000 on Workers Paid`,
    );
  }
  line(`reached at: ${reachedAt(settings, account).join(', ')}`);
  if (account === undefined) {
    line(input.accountNotRead ?? `account: not read, since ${NO_CREDENTIALS}`);
    return;
  }
  describeAccount(plan, settings, account);
}
