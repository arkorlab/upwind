import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { type AccountView, readAccount, recordPackage } from './account.ts';
import { activate, confirmLive } from './activate.ts';
import { openAgent } from './agent-session.ts';
import type { AccountScope, ScriptSubdomain } from './cloudflare/workers.ts';
import type { DeploySettings } from './config.ts';
import { cronSecretIn, cronTableOf, holdCrons } from './crons.ts';
import { uploadEdgeVersion } from './edge-version.ts';
import { uploadFunctions } from './functions.ts';
import { pointerOf } from './history.ts';
import { ensureInfra } from './infra.ts';
import { appRuntimeOf, type ProjectNames, projectNames } from './names.ts';
import { type DeployOutcome, outcomeOf, report, summarize, UNCONFIRMED_EXIT } from './outcome.ts';
import type { CheckResult } from './path-checks.ts';
import { publishPointer } from './pointer.ts';
import type { Preflight } from './preflight.ts';
import { withProjectLock } from './project-lock.ts';
import { lettable, retainDeployments } from './retention.ts';
import { shippedWorkers } from './shipped.ts';
import { stageBuild } from './stage.ts';
import { ensureStores } from './stores.ts';
import { remoteTarget } from './target.ts';
import { holdReach } from './uploads.ts';
import { ensureWorld, workflowWorld } from './workflow-world.ts';

/** A run of the deployment that is live already confirms it, and deploys nothing (`finishLive`). */
const CONFIRM_PREBUILT = '`upwind deploy --prebuilt`';

/**
 * A deployment made on the account, once the plan has been checked (`command.ts`): its stores and
 * the Workers behind its Functions found or made, the build staged through the deploy agent, its
 * Functions uploaded, its workflows let run (`workflow-world.ts`), its pointer published, the edge's
 * version for it uploaded, checked, and made the live one (`activate.ts`), and the edge's Cron
 * Triggers set to the deployment's cron jobs (`crons.ts`).
 *
 * Nothing a visitor reaches changes before that last step, except the Workers behind the Functions
 * where this version of upwind ships them otherwise — which every deployment still live uses, and
 * which therefore answer every deployment a version of upwind has made. A run stopped anywhere
 * before it can be run again: every write is under a digest or the deployment's id, and every
 * upload is found again by its tag.
 */

export { type DeployOutcome, report, took, UNCONFIRMED_EXIT } from './outcome.ts';

export interface DeployRun {
  readonly scope: AccountScope;
  readonly account: AccountView;
  readonly settings: DeploySettings;
  readonly plan: Preflight;
  readonly secrets: ReadonlyMap<string, string>;
  readonly message: string | undefined;
  readonly resetCacheKey: boolean;
  readonly fetch?: typeof fetch | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly now?: (() => number) | undefined;
  /** When the command began, by `Date.now()`: what the time it took is counted from. */
  readonly startedAt?: number | undefined;
  /** Told what the run came to, once it has (`DeployOutcome`). */
  readonly observe?: ((outcome: DeployOutcome) => void) | undefined;
}

function say(text: string): void {
  console.log(`upwind: ${text}`);
}

/** Where the site is reached on the account's side, as the edge's names and its first one. */
export function siteOf(
  settings: DeploySettings,
  names: ProjectNames,
  subdomain: string,
): { readonly hostnames: readonly string[]; readonly origin: URL } {
  const workersDev = `${names.edge}.${subdomain}.workers.dev`;
  const hostnames = [...(settings.workersDev ? [workersDev] : []), ...settings.hostnames];
  const [first] = hostnames;
  if (first === undefined) {
    throw new Error(
      'nothing reaches the edge: deploy.workersDev is false, and no hostname is named',
    );
  }
  return { hostnames, origin: new URL(`https://${first}/`) };
}

/** The host the site is known by: the first of its hostnames, or the edge's name on workers.dev. */
export function originHostOf(
  settings: DeploySettings,
  names: ProjectNames,
  subdomain: string,
): string {
  return settings.hostnames[0] ?? `${names.edge}.${subdomain}.workers.dev`;
}

/**
 * The edge's reach narrowed to what the settings say, once the new version has the traffic; until
 * then the live version kept what it was reached on (`uploadEdgeVersion`). A failure here leaves
 * the deployment live, and the next run narrows it.
 */
export async function narrowReach(
  scope: AccountScope,
  edge: string,
  reach: ScriptSubdomain,
): Promise<void> {
  try {
    await holdReach(scope, edge, reach);
  } catch (error) {
    console.warn(
      `upwind: ${edge} is still reached where deploy.workersDev no longer says: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * The project recorded as this package's, once the edge serves a deployment of it (`OwnerMark`).
 * Said where it could not be: the deployment is live either way, and the next deploy writes it.
 */
async function recordDeployer(run: DeployRun, names: ProjectNames): Promise<void> {
  try {
    await recordPackage(run.scope, names.artifactsBucket, run.settings.packageName);
  } catch (error) {
    console.warn(
      `upwind: warning: the deployment is live, and ${names.artifactsBucket} does not say which package deployed it: ${error instanceof Error ? error.message : String(error)}; the next deploy writes it`,
    );
  }
}

/** Every deployment the edge's deployment held as the run began, by the tags of its versions. */
function liveIn(account: AccountView): readonly (string | undefined)[] {
  return account.live?.versions.map((share) => share.deploymentId) ?? [];
}

/**
 * The deployments a run's cleanup may let go of, the run's own made live. The one live until then
 * is the first kept to go back to, so the agent may retire it only where none is: the run's key
 * works while visitors are still served by it.
 */
function letGoBy({ account, settings, plan }: DeployRun, names: ProjectNames): ReadonlySet<string> {
  const before = settings.keep > 0 ? liveIn(account) : [];
  return lettable(names, account.projectWorkers, [plan.bundle.deploymentId, ...before]);
}

/**
 * The older deployments cleaned up, once this one is live (`retention.ts`): best done, and said
 * where it could not be — the deployment is live either way, and the next run tries again.
 */
async function cleanUp(
  run: DeployRun,
  names: ProjectNames,
  through: Pick<Parameters<typeof retainDeployments>[0], 'cache' | 'lettable' | 'world'>,
): Promise<void> {
  try {
    const retention = await retainDeployments({
      scope: run.scope,
      names,
      keep: run.settings.keep,
      deploymentId: run.plan.bundle.deploymentId,
      ...through,
      now: run.now,
    });
    say(`kept ${retention.kept.join(', ')}`);
    if (retention.deleted.length > 0) {
      say(`deleted the Functions of ${retention.deleted.join(', ')}`);
    }
    if (retention.left.length > 0) {
      say(
        `left the Functions of ${retention.left.join(', ')} to the next deploy: live when this one began`,
      );
    }
    if (retention.unread.length > 0) {
      say(
        `left ${retention.unread.join(', ')} alone: the edge's version for each holds no pointer this version of upwind can read, as where a newer one deployed it`,
      );
    }
    if (retention.orphans.length > 0) {
      say(`deleted ${retention.orphans.join(', ')}, which no deployment named`);
    }
    for (const { deploymentId, runs } of retention.unfinished) {
      say(
        `kept the workflow Function of ${deploymentId}, with ${String(runs)} workflow ${runs === 1 ? 'run' : 'runs'} to finish; a deploy after that deletes it`,
      );
    }
  } catch (error) {
    console.warn(
      `upwind: warning: the deployment is live, and older ones were not cleaned up: ${error instanceof Error ? error.message : String(error)}; the next deploy tries again`,
    );
  }
}

/**
 * Whether the live version answers as the deployment it is tagged with, unnamed, and passes the
 * project's checks: what the version's own pointer names — the manifest — read from what the
 * version was uploaded with. Said where it does not; nothing where it does.
 */
async function unconfirmedLive(
  run: DeployRun,
  input: { readonly names: ProjectNames; readonly origin: URL; readonly versionId: string },
  checked: (results: readonly CheckResult[]) => void,
): Promise<number | undefined> {
  const deploymentId = run.plan.bundle.deploymentId;
  const pointer = await pointerOf(run.scope, input.names.edge, input.versionId);
  if (pointer?.manifestId === undefined) {
    console.error(
      `upwind: ${deploymentId} is live, and ${input.names.edge}'s version ${input.versionId} names no manifest this run can confirm it by; nothing was changed`,
    );
    return 1;
  }
  const confirmed = await confirmLive({
    origin: input.origin,
    expected: { deploymentId, manifestId: pointer.manifestId, versionId: input.versionId },
    checks: run.settings.checks,
    fetch: run.fetch,
    sleep: run.sleep,
    now: run.now,
    checked,
  });
  if (confirmed.kind === 'live') {
    return undefined;
  }
  const code = report(confirmed, deploymentId, input.origin, { confirmWith: CONFIRM_PREBUILT });
  console.error(
    "upwind: the edge's reach and the deployments before it are left as they are until it answers as it should",
  );
  return code;
}

/**
 * A run of the deployment that is live already. Staged again, it would be staged without the
 * deployment before it, whose files its open pages still ask for; and switched to again, it would
 * be switched from itself. What a run that made it live may have left undone is done, though, and
 * nothing else: the edge's reach and its Cron Triggers, which a run sets only once its deployment
 * is live, and the cleanup of older deployments, which takes the agent — a failure of any is left
 * for the next run, which may be this one.
 *
 * Neither is done before the deployment is confirmed live, as a deploy confirms one it has just
 * switched to: a run that made it live may have ended with it unconfirmed, or failing its checks,
 * and what such a run would not have done, this one does not do either — least of all delete the
 * Functions of the deployment it would be rolled back to.
 */
async function finishLive(
  run: DeployRun,
  input: {
    readonly names: ProjectNames;
    readonly subdomain: string;
    readonly reach: ScriptSubdomain;
    readonly origin: URL;
    readonly versionId: string;
  },
): Promise<number> {
  const { scope, account, settings, plan } = run;
  const { names } = input;
  const deploymentId = plan.bundle.deploymentId;
  const url = input.origin.href;
  let checks: readonly CheckResult[] = [];
  const unconfirmed = await unconfirmedLive(run, input, (results) => {
    checks = results;
  });
  if (unconfirmed !== undefined) {
    run.observe?.(
      unconfirmed === UNCONFIRMED_EXIT
        ? { kind: 'unconfirmed', deploymentId, url }
        : { kind: 'live-failing', deploymentId, url, checks },
    );
    return unconfirmed;
  }
  await narrowReach(scope, names.edge, input.reach);
  const scheduled = await holdCrons(
    scope,
    names.edge,
    cronTableOf(plan.bundle.crons),
    plan.bundle.deploymentId,
  );
  const stores = await ensureStores({
    scope,
    names,
    account,
    storage: settings.storage,
    packageName: settings.packageName,
  });
  await recordDeployer(run, names);
  const scripts = await shippedWorkers();
  const existing = new Set(account.projectWorkers);
  // The edge's deployment stays as it is, and so does every deployment it holds, this one with them.
  const letGo = lettable(names, account.projectWorkers, liveIn(account));
  const session = await openAgent({
    scope,
    names,
    stores,
    script: scripts.agent,
    subdomain: input.subdomain,
    mode: 'deploy',
    seeds: [],
    retires: [...letGo],
    live: deploymentId,
    existing,
    withCache: true,
    withWorld: existing.has(names.workflow),
    fetch: run.fetch,
    sleep: run.sleep,
    now: run.now,
  });
  try {
    const agent = session.client;
    const originHost = originHostOf(settings, names, input.subdomain);
    const world = workflowWorld({ scope, names, scripts, originHost, existing, agent });
    await world.tellLive(deploymentId);
    const { cache } = remoteTarget(agent, plan.bundleDir);
    await cleanUp(run, names, { cache, lettable: letGo, world });
  } finally {
    await session.close();
  }
  say(`${deploymentId} was live already at ${url}, and answers as it: no new deployment was made`);
  summarize(run, checks);
  run.observe?.({ kind: 'already-live', deploymentId, url, checks });
  return scheduled ? 0 : 1;
}

/**
 * Make the deployment under project exclusion. A caller's earlier account view is never used:
 * the account is read again only after acquisition, and the command checks that same view.
 */
export async function deployToAccount(
  input: Omit<DeployRun, 'account'> & { readonly account?: AccountView },
  inspect?: (account: AccountView, scope: AccountScope) => Promise<number | undefined>,
): Promise<number> {
  if (input.plan.problems.length > 0) {
    throw new Error(input.plan.problems.join('; '));
  }
  const names = projectNames(input.settings.project);
  return withProjectLock(
    input.scope,
    names,
    async (held) => {
      const account = await readAccount(held.scope, names, input.settings, {
        workflows: input.plan.bundle.functions.workflow !== undefined,
      });
      const stopped = await inspect?.(account, held.scope);
      if (stopped !== undefined) {
        return stopped;
      }
      if (account.problems.length > 0) {
        throw new Error(account.problems.join('; '));
      }
      return deployWhileLocked({ ...input, account, scope: held.scope, fetch: held.fetch });
    },
    { fetch: input.fetch },
  );
}

/** Provision, activate and retain, with the fresh account view held by `deployToAccount`. */
async function deployWhileLocked(run: DeployRun): Promise<number> {
  const { scope, account, settings, plan } = run;
  const { bundle, bundleDir } = plan;
  const names = projectNames(settings.project);
  const subdomain = account.subdomain;
  if (subdomain === undefined) {
    throw new Error('the account has no workers.dev subdomain');
  }
  const site = siteOf(settings, names, subdomain);
  const reach: ScriptSubdomain = { enabled: settings.workersDev, previews_enabled: false };
  const live = account.live?.versions.find((share) => share.percentage > 0);
  if (live?.deploymentId === bundle.deploymentId) {
    return finishLive(run, {
      names,
      subdomain,
      reach,
      origin: site.origin,
      versionId: live.versionId,
    });
  }
  const previous = live?.deploymentId;
  const existing = new Set(account.projectWorkers);
  const originHost = originHostOf(settings, names, subdomain);
  const workflows = bundle.functions.workflow !== undefined;
  say('finding or making the stores');
  const stores = await ensureStores({
    scope,
    names,
    account,
    storage: settings.storage,
    packageName: settings.packageName,
  });
  const scripts = await shippedWorkers();
  const infra = await ensureInfra({
    scope,
    names,
    stores,
    scripts,
    existing,
    live: account.live !== undefined,
    resetCacheKey: run.resetCacheKey,
  });
  const worldInput = { scope, names, scripts, originHost, existing };
  const worldUploaded = await ensureWorld({ ...worldInput, workflows });
  const shared = [...infra.uploaded, ...worldUploaded];
  for (const uploaded of shared) {
    say(`uploaded ${uploaded}`);
    existing.add(uploaded);
  }
  const letGo = letGoBy(run, names);
  const session = await openAgent({
    scope,
    names,
    stores,
    script: scripts.agent,
    subdomain,
    mode: 'deploy',
    seeds: [bundle.deploymentId],
    retires: [...letGo],
    existing,
    withCache: true,
    withWorld: existing.has(names.workflow),
    fetch: run.fetch,
    sleep: run.sleep,
    now: run.now,
  });
  existing.add(names.agent);
  const world = workflowWorld({ ...worldInput, agent: session.client });
  try {
    say(`staging ${bundle.deploymentId}`);
    const staged = await stageBuild({
      agent: session.client,
      bundleDir,
      bundle,
      json: await readFile(path.join(bundleDir, 'bundle.json'), 'utf8'),
      names,
      owner: scope.accountId,
      originHost,
      previous,
      now: run.now,
    });
    const functions = await uploadFunctions({
      scope,
      names,
      bundleDir,
      bundle,
      stores,
      token: staged.token,
      secrets: run.secrets,
      logs: settings.logs,
      existing,
      bindings: settings.bindings,
      originHost,
    });
    say(`uploaded ${functions.join(', ')}`);
    // Before a request reaches the deployment, the project's checks among them: any may start a run.
    await world.open(bundle, [...existing, ...functions]);
    const pointer = await publishPointer({
      target: remoteTarget(session.client, bundleDir),
      staged,
      settings,
      now: run.now,
      sleep: run.sleep,
    });
    const message = run.message ?? `upwind deploy ${bundle.deploymentId}`;
    const crons = cronTableOf(bundle.crons);
    const edge = await uploadEdgeVersion({
      scope,
      names,
      stores,
      script: scripts.edge,
      pointer,
      app: appRuntimeOf(names.project, bundle),
      goRoutes:
        bundle.middleware?.runtime === 'go' ||
        bundle.entrypoints.some((entry) => entry.runtime === 'go'),
      hostnames: site.hostnames.join(','),
      images: settings.images,
      reach,
      message,
      existing,
      crons,
      cronSecret: cronSecretIn(run.secrets),
      keepSecrets: false,
      sleep: run.sleep,
      now: run.now,
    });
    say(`checking ${names.edge} version ${edge.versionId}`);
    let checks: readonly CheckResult[] = [];
    const activation = await activate({
      scope,
      edge: names.edge,
      origin: site.origin,
      expected: {
        deploymentId: bundle.deploymentId,
        manifestId: staged.manifestId,
        versionId: edge.versionId,
      },
      first: edge.live,
      checks: settings.checks,
      message,
      fetch: run.fetch,
      sleep: run.sleep,
      now: run.now,
      checked: (results) => {
        checks = results;
      },
    });
    const switched = activation.kind === 'live' || activation.kind === 'unconfirmed';
    if (switched) {
      if (!edge.live) {
        await narrowReach(scope, names.edge, reach);
      }
      await recordDeployer(run, names);
    }
    if (switched || activation.kind === 'failing') {
      await world.tellLive(bundle.deploymentId);
    }
    const scheduled = !switched || (await holdCrons(scope, names.edge, crons, bundle.deploymentId));
    const reported = report(activation, bundle.deploymentId, site.origin, {
      first: edge.live,
      previous,
      confirmWith: CONFIRM_PREBUILT,
    });
    const code = reported === 0 && !scheduled ? 1 : reported;
    if (activation.kind === 'live') {
      // What a person deploying reads first — where it is, how long it took, how its checks were
      // answered — and then what was cleaned up, which is what they read when something is off.
      summarize(run, checks);
      const { cache } = remoteTarget(session.client, bundleDir);
      await cleanUp(run, names, { cache, lettable: letGo, world });
      console.log(
        '  next: `upwind deployments` lists the deployments; `upwind rollback` goes back to the one before',
      );
    }
    run.observe?.(
      outcomeOf(activation, bundle.deploymentId, site.origin, {
        checks,
        previous,
        first: edge.live,
      }),
    );
    return code;
  } finally {
    await session.close();
  }
}
