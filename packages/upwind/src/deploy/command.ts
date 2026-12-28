import { note } from '@stayingupwind/telemetry';

import { recordStage } from '../diagnostics.ts';
import { type JsonValue, setJson, toJson } from '../output.ts';
import { noteBundle } from '../telemetry.ts';
import { type AccountView, readAccount, resolveAccount } from './account.ts';
import type { DeployOptions } from './args.ts';
import { buildForDeploy, readBuildNote } from './build.ts';
import { createCloudflareClient } from './cloudflare/client.ts';
import type { AccountScope } from './cloudflare/workers.ts';
import { type DeploySettings, readDeploySettings } from './config.ts';
import { type CloudflareCredentials, credentialsName } from './credentials.ts';
import { type DeployOutcome, deployToAccount, took } from './deploy-run.ts';
import { readSecrets, reservedNames } from './env.ts';
import {
  type BindingCheck,
  bindingProblems,
  checkBindings,
  ownStoreProblems,
  ownWorldProblems,
} from './existing-bindings.ts';
import { projectNames } from './names.ts';
import { capacityProblems, describePlan, planJson } from './plan-view.ts';
import { type Preflight, preflight } from './preflight.ts';
import {
  type DeployMode,
  missingToken,
  type Refusal,
  reportRefusals,
  settingsRefusals,
  unreadSettings,
  unusableBinding,
  unusableSecrets,
} from './readiness.ts';
import { recordedStores } from './stores.ts';

/**
 * `upwind deploy`: check what can be checked before building, build for a deploy, check the build
 * and the account and say what a deploy will do — and then, unless `--dry-run` says to stop there,
 * do it (`deploy-run.ts`).
 *
 * Nothing that reaches the account comes before everything that can be refused without it, and the
 * project's own code — its configuration and its build — runs only after the credentials were taken
 * out of the environment (`cli.ts`). What can be refused without a build is refused before one
 * (`readiness.ts`): a build takes minutes, and a missing token was found only after it.
 */

/** Where the run has got to: for telemetry, as it was, and for a failure's summary. */
function stageIs(stage: string): void {
  note({ stage });
  recordStage(stage);
  setJson({ stage });
}

function reportProblems(problems: readonly string[]): void {
  const things = problems.length === 1 ? 'one thing stops' : `${problems.length} things stop`;
  console.error(`upwind: ${things} this deployment:`);
  for (const problem of problems) {
    console.error(`  - ${problem}`);
  }
}

/**
 * The build to deploy: one made now, or the one `--prebuilt` names, which has to be one a deploy
 * built. Nothing where there is none to go on with — a failed build, or a build that stops there.
 */
async function buildToDeploy(options: DeployOptions): Promise<number | undefined> {
  if (options.prebuilt) {
    if ((await readBuildNote(options.projectDir)) !== undefined) {
      return undefined;
    }
    console.error(
      'upwind: --prebuilt deploys what `upwind deploy --build-only` built, and nothing it built is here; build with it first — `upwind build` leaves a build for `upwind preview`, which a deploy does not take',
    );
    return 1;
  }
  const built = await buildForDeploy(options.projectDir, {}, options);
  if ('exitCode' in built) {
    return built.exitCode;
  }
  setJson({ deploymentId: built.deploymentId });
  if (options.buildOnly) {
    console.log(
      `upwind: built ${built.deploymentId} for a deploy; the account was not read, and nothing on it was checked`,
    );
    console.log(
      '  next: `upwind deploy --prebuilt` deploys this same build, with CLOUDFLARE_API_TOKEN set or a cf or wrangler login',
    );
    return 0;
  }
  return undefined;
}

/** Whether the bundle is the one the deploy's own build note names; said where it is not. */
async function isNotedBuild(options: DeployOptions, plan: Preflight): Promise<boolean> {
  const noted = (await readBuildNote(options.projectDir))?.deploymentId;
  if (noted === plan.bundle.deploymentId) {
    return true;
  }
  console.error(
    `upwind: the bundle in ${options.projectDir} is ${plan.bundle.deploymentId}, and the deploy build note names ${noted ?? 'none'}; build it again with \`upwind deploy --build-only\``,
  );
  return false;
}

/** What a run reaches Cloudflare with, and waits with; a test gives it fakes. */
export interface DeployIo {
  readonly fetch?: typeof fetch | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly now?: (() => number) | undefined;
  /** Told what a deploy that reached the account came to (`DeployOutcome`). */
  readonly observe?: ((outcome: DeployOutcome) => void) | undefined;
}

/** What a run has once nothing stops it before the build: its settings and secrets. */
interface Ready {
  readonly settings: DeploySettings;
  readonly secrets: ReadonlyMap<string, string>;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Everything that can be refused before the build, from the project and the environment alone: the
 * settings, a token where the deploy has to reach the account, and the secrets. Refused, it is said,
 * and the exit code is what comes back. Nothing here reaches the account: what the build would
 * refuse is still found before anything does.
 */
async function readyToBuild(
  options: DeployOptions,
  credentials: CloudflareCredentials | undefined,
): Promise<Ready | number> {
  const mode: DeployMode = options;
  const refuse = (refusals: readonly Refusal[]): number => {
    const [first] = refusals;
    stageIs(first?.stage ?? 'refused-before-build');
    setJson({ problems: refusals.map((refusal) => refusal.problem) });
    reportRefusals(refusals, mode);
    return 1;
  };
  let settings: DeploySettings;
  try {
    settings = await readDeploySettings(options.projectDir, { keep: options.keep });
  } catch (error) {
    return refuse([unreadSettings(messageOf(error))]);
  }
  noteSettings(settings);
  setJson({ project: settings.project });
  const refusals = settingsRefusals(settings);
  // A deploy that changes the account needs the token; a plan and a build do not.
  if (credentials === undefined && !options.dryRun && !options.buildOnly) {
    refusals.unshift(missingToken());
  }
  const secrets = await secretsFor(options, settings, refusals);
  const clashing = bindingProblems({
    bindings: settings.bindings,
    names: projectNames(settings.project),
    storage: settings.storage,
    secrets: [...settings.secrets, ...secrets.keys()],
  });
  refusals.push(...clashing.map((problem) => unusableBinding(problem, settings.file)));
  return refusals.length > 0 ? refuse(refusals) : { settings, secrets };
}

/**
 * The deployment's secrets, read before the build so that one nothing sets stops a deploy before it
 * builds. Not for `--build-only`: a build for a later deploy holds no secret, and the job that makes
 * it is often one that has none — they are the deploy's, read when `--prebuilt` runs.
 */
async function secretsFor(
  options: DeployOptions,
  settings: DeploySettings,
  refusals: Refusal[],
): Promise<ReadonlyMap<string, string>> {
  if (options.buildOnly) {
    return new Map();
  }
  try {
    return await readSecrets({
      files: options.envFiles,
      names: settings.secrets,
      env: process.env,
      reserved: reservedNames(settings.storage),
    });
  } catch (error) {
    refusals.push(unusableSecrets(messageOf(error)));
    return new Map();
  }
}

/** What a deploy that ran to its end puts in its result: how it ended, and how long it took. */
function noteFinished(exitCode: number, startedAt: number): void {
  setJson({
    ...(exitCode === 0 && { stage: 'deployed' }),
    durationMs: Date.now() - startedAt,
    took: took(Date.now() - startedAt),
  });
}

async function scopeOf(
  credentials: CloudflareCredentials | undefined,
  io: DeployIo,
): Promise<AccountScope | undefined> {
  if (credentials === undefined) {
    return undefined;
  }
  const { fetch, now, sleep } = io;
  const client = createCloudflareClient({ apiToken: credentials.apiToken, fetch, now, sleep });
  return {
    client,
    accountId: await resolveAccount(client, credentials.accountId, credentialsName(credentials)),
  };
}

/** How a deploy's configuration is shaped, by counts and switches rather than by any of its names. */
function noteSettings(settings: DeploySettings): void {
  const storage: Record<string, number> = {};
  for (const binding of settings.storage) {
    storage[binding.kind] = (storage[binding.kind] ?? 0) + 1;
  }
  note({
    has_config_file: settings.file !== undefined,
    workers_dev: settings.workersDev,
    hostname_count: settings.hostnames.length,
    keep_resolved: settings.keep,
    storage_kinds: storage,
    secret_count: settings.secrets.length,
    images: settings.images,
    check_count: settings.checks.length,
    csp_nonce: settings.cspNonce === undefined ? 'off' : settings.cspNonce.mode,
    logs: settings.logs,
  });
}

/** The size of what a deploy would make. */
function notePlan(plan: Preflight): void {
  note({
    function_count: plan.functions.length,
    projected_workers: plan.projectedWorkers,
    problem_count: plan.problems.length,
    warning_count: plan.warnings.length,
    cron_count: plan.bundle.crons?.length ?? 0,
  });
}

/** Why the plan says nothing of the account, where it does not. */
function accountNotRead(
  options: DeployOptions,
  bound: BindingCheck | undefined,
): string | undefined {
  if (options.dryRun) {
    return 'account: not read, so nothing about it was checked — what it holds, its limits and what is live there (set CLOUDFLARE_API_TOKEN, or log in with `cf auth login` or `wrangler login`, to check them)';
  }
  return (bound?.problems.length ?? 0) > 0
    ? 'account: not read further, since deploy.bindings refers to what it does not hold'
    : undefined;
}

/** What the run was asked to do, as a `--json` result says it. */
function modeOf(options: DeployOptions): string {
  if (options.dryRun) {
    return 'dry-run';
  }
  return options.buildOnly ? 'build-only' : 'deploy';
}

/**
 * The run that builds the same again, with the flag where the build was webpack's: without it the
 * next run builds with Turbopack, which a project with a `webpack` function of its own fails at.
 */
function buildsAgain(options: DeployOptions): string {
  return options.webpack === true ? 'upwind deploy --webpack' : 'upwind deploy';
}

/** What a dry run ends with once nothing stops it: that it changed nothing, and what deploys it. */
function endDryRun(options: DeployOptions, plan: Preflight): number {
  stageIs('dry-run');
  console.log('upwind: a dry run: nothing on the account was changed');
  if (!options.prebuilt && plan.ownedDurableObjects === undefined) {
    console.log(
      `  next: \`upwind deploy --prebuilt\` deploys this same build; \`${buildsAgain(options)}\` builds it again`,
    );
  }
  return 0;
}

function preflightForDeploy(
  options: DeployOptions,
  settings: Parameters<typeof preflight>[0]['settings'],
  secrets: Parameters<typeof preflight>[0]['secrets'],
): Promise<Preflight> {
  return preflight({
    projectDir: options.projectDir,
    settings,
    secrets,
    ...(options.dryRun && { ownedObjectPreview: true as const }),
  });
}

/**
 * The bindings of `deploy.bindings` to a store of the project's own, or to a Worker its workflows run
 * on, which are refused. The stores by all that the project's mark records (`recordedStores`): one that
 * a stopped deploy made and did not record is one that a destroy finds and deletes with the rest.
 */
async function ownResourcesBound(
  scope: AccountScope,
  { bindings, project }: DeploySettings,
  account: AccountView,
): Promise<string[]> {
  if (bindings.length === 0) {
    return [];
  }
  const names = projectNames(project);
  const made = account.owner === undefined ? {} : await recordedStores(scope, names, account.owner);
  return [
    ...ownWorldProblems(bindings, names, account.projectWorkers),
    ...ownStoreProblems(bindings, names, made),
  ];
}

/** What `upwind deploy` exits with. */
export async function runDeploy(
  options: DeployOptions,
  credentials: CloudflareCredentials | undefined,
  io: DeployIo = {},
): Promise<number> {
  const startedAt = Date.now();
  setJson({ mode: modeOf(options), prebuilt: options.prebuilt });
  const ready = await readyToBuild(options, credentials);
  if (typeof ready === 'number') {
    return ready;
  }
  const { settings, secrets } = ready;
  const buildStartedAt = Date.now();
  const stopped = await buildToDeploy(options);
  note({ build_ms: options.prebuilt ? undefined : Date.now() - buildStartedAt });
  if (stopped !== undefined) {
    stageIs(stopped === 0 ? 'built' : 'build-failed');
    return stopped;
  }
  await noteBundle(options.projectDir);
  const plan = await preflightForDeploy(options, settings, secrets);
  notePlan(plan);
  setJson({ deploymentId: plan.bundle.deploymentId, warnings: [...plan.warnings] });
  if (!(await isNotedBuild(options, plan))) {
    stageIs('stale-build');
    return 1;
  }
  if (plan.problems.length > 0) {
    stageIs('refused-locally');
    describePlan({
      plan,
      settings,
      secrets,
      account: undefined,
      accountNotRead: 'account: not read, since local build checks failed',
    });
    for (const warning of plan.warnings) {
      console.warn(`upwind: warning: ${warning}`);
    }
    setJson({ problems: [...plan.problems] });
    reportProblems(plan.problems);
    return 1;
  }
  const names = projectNames(settings.project);
  const scope = await scopeOf(credentials, io);
  // Read, and never written: before the lock, so a reference the account does not hold stops the
  // deploy while nothing on the account has changed.
  const bound: BindingCheck | undefined =
    scope === undefined || settings.bindings.length === 0
      ? undefined
      : await checkBindings(scope, settings.bindings, projectNames(settings.project));
  const inspect = (
    account: AccountView | undefined,
    own: readonly string[] = [],
  ): number | undefined => {
    describePlan({
      plan,
      settings,
      secrets,
      account,
      bound,
      accountNotRead: accountNotRead(options, bound),
    });
    setJson({ plan: planJson({ plan, settings, secrets, account, bound }) });
    for (const warning of plan.warnings) {
      console.warn(`upwind: warning: ${warning}`);
    }
    if (bound !== undefined) {
      for (const unread of bound.unchecked) {
        console.warn(
          `upwind: warning: deploy.bindings ${unread} was not checked: the token cannot read it, and Cloudflare checks it when it takes the upload`,
        );
      }
      for (const secret of bound.inherited) {
        console.warn(
          `upwind: warning: deploy.bindings ${secret} was found, and its scopes are its store's, which were not checked: Cloudflare binds it only where they include Workers`,
        );
      }
    }
    const problems = [
      ...plan.problems,
      ...(bound?.problems ?? []),
      ...(account === undefined
        ? []
        : [...account.problems, ...own, ...capacityProblems(plan, settings, account)]),
    ];
    if (account !== undefined) {
      note({
        account_project_workers: account.projectWorkers.length,
        first_deployment: account.live === undefined,
        account_problem_count: account.problems.length,
      });
    }
    if (problems.length > 0) {
      stageIs('refused-by-account');
      setJson({ problems });
      reportProblems(problems);
      return 1;
    }
    return options.dryRun ? endDryRun(options, plan) : undefined;
  };
  if (scope === undefined) {
    return inspect(undefined) ?? 0;
  }
  const inspectAccount = async (
    account: AccountView,
    from: AccountScope,
  ): Promise<number | undefined> =>
    inspect(account, await ownResourcesBound(from, settings, account));
  if (options.dryRun) {
    const account = await readAccount(scope, names, settings, {
      workflows: plan.bundle.functions.workflow !== undefined,
    });
    return (await inspectAccount(account, scope)) ?? 0;
  }
  if ((bound?.problems.length ?? 0) > 0) {
    // Refused before the lock, which is the first thing a deploy writes.
    return inspect(undefined) ?? 1;
  }
  // The deploy acquires exclusion before reading the view checked above, and keeps it through
  // provisioning, activation and retention, including the agent's cleanup.
  const deployStartedAt = Date.now();
  stageIs('deploying');
  const deployed = await deployToAccount(
    {
      scope,
      settings,
      plan,
      secrets,
      message: options.message,
      resetCacheKey: options.resetCacheKey,
      startedAt,
      ...io,
      observe: (outcome) => {
        setJson({ outcome: outcomeJson(outcome) });
        if (outcome.kind !== 'live' && outcome.kind !== 'already-live') {
          // How it ended, in the result as in the summary: not the `deploying` it started as.
          recordStage(outcome.kind);
          setJson({ stage: outcome.kind });
        }
        io.observe?.(outcome);
      },
    },
    inspectAccount,
  );
  note({
    deploy_ms: Date.now() - deployStartedAt,
    ...(deployed === 0 && { stage: 'deployed' }),
  });
  noteFinished(deployed, startedAt);
  return deployed;
}

/** An outcome as a `--json` result carries it: a check that expects no status says `null`. */
function outcomeJson(outcome: DeployOutcome): JsonValue {
  return toJson({
    ...outcome,
    ...('checks' in outcome && {
      checks: outcome.checks.map((checked) => ({ ...checked, expect: checked.expect ?? null })),
    }),
  });
}
