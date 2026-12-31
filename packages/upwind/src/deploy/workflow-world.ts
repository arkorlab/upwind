import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import { compareCodeUnits } from '@stayingupwind/core/util';
import {
  type DeploymentStanding,
  DISPATCH_ORIGIN_BINDING,
  WORKFLOW_COMPATIBILITY_FLAGS,
  WORKFLOW_DISPATCH_BINDING,
  WORKFLOW_NAMESPACE_CLASSES,
  WORKFLOW_PROJECT_NAME_BINDING,
} from '@stayingupwind/workflow/protocol';

import type { AgentClient } from './agent-client.ts';
import type { WorkerBinding } from './cloudflare/form.ts';
import type { AccountScope } from './cloudflare/workers.ts';
import { firstMigration, uploadInfra } from './infra.ts';
import { deploymentOfScript, isWorkflowScript, type ProjectNames } from './names.ts';
import type { WorkerRole, WorkerScript } from './shipped.ts';
import { AGENT_PATHS } from './workers/protocol.ts';

/**
 * What a project's workflows run on, for a build that uses the Workflow SDK: the World, a Worker
 * whose Durable Objects keep the project's runs, and the dispatcher, a Worker that hands a run's
 * messages to the workflow Function of the deployment the run is on (`@stayingupwind/workflow`).
 *
 * The World is the project's, and holds what no deploy may lose: it is made once, and uploaded again
 * only where this version of upwind ships another. A run stays on the deployment it began on, so the
 * dispatcher is bound to the workflow Function of every deployment that still has one, and is
 * uploaded again as they come and go. Which those are is read off the account, as everything a deploy
 * knows is: a Function's name says whose it is.
 */

/**
 * Where the Workflow SDK reads the host a project is served on, as Vercel gives it: what the address
 * of a webhook a workflow makes begins with, which without it is `localhost`'s.
 */
export const SITE_HOST_VARIABLE = 'VERCEL_URL';

/** The two Workers a project's workflows run on: the World, and the dispatcher. */
export function worldWorkers(names: ProjectNames): readonly [string, string] {
  return [names.workflow, names.workflowDispatch];
}

/** The World's namespaces, as the World itself is bound to them, and as any other Worker is. */
function namespaceBindings(scriptName?: string): WorkerBinding[] {
  return Object.entries(WORKFLOW_NAMESPACE_CLASSES).map(([name, objectClass]) => {
    return {
      type: 'durable_object_namespace',
      name,
      class_name: objectClass,
      ...(scriptName !== undefined && { script_name: scriptName }),
    };
  });
}

/** The World's objects, as every Function of a build that uses the SDK is bound to them. */
export function worldBindings(names: ProjectNames): WorkerBinding[] {
  return namespaceBindings(names.workflow);
}

export interface WorldInput {
  readonly scope: AccountScope;
  readonly names: ProjectNames;
  readonly scripts: Readonly<Record<WorkerRole, WorkerScript>>;
  /** The host the site is served on: what a delivery is addressed to. */
  readonly originHost: string;
  /** The Workers the account holds now, by name. */
  readonly existing: ReadonlySet<string>;
}

/**
 * Bind the dispatcher to the workflow Functions among these Workers and to no other, where it is not
 * bound so already; whether it was uploaded for it.
 */
async function dispatchTo(input: WorldInput, workers: Iterable<string>): Promise<boolean> {
  const { names } = input;
  const functions = new Map<string, string>();
  for (const worker of workers) {
    const deploymentId = deploymentOfScript(names.project, worker);
    if (deploymentId !== undefined && isWorkflowScript(names.project, worker)) {
      functions.set(deploymentId, worker);
    }
  }
  // In one order whatever order the account lists them in: the same Functions are the same upload.
  const ordered = [...functions].toSorted(([a], [b]) => compareCodeUnits(a, b));
  return uploadInfra(input, {
    name: names.workflowDispatch,
    script: input.scripts['workflow-dispatch'],
    bindings: [
      {
        type: 'plain_text',
        name: DISPATCH_ORIGIN_BINDING,
        text: `https://${input.originHost}`,
      },
      ...ordered.map(([name, service]) => ({ type: 'service', name, service }) as const),
    ],
  });
}

/**
 * Upload the World where it is not this version's, and the dispatcher before it, which its binding has
 * to find there; the Workers uploaded. Nothing for a project that has no workflows and never had any:
 * one that did has their runs still, whatever the build being deployed has.
 */
export async function ensureWorld(
  input: WorldInput & { readonly workflows: boolean },
): Promise<readonly string[]> {
  const { names, existing } = input;
  const uploaded: string[] = [];
  if (!input.workflows && !existing.has(names.workflow)) {
    return uploaded;
  }
  if (await dispatchTo(input, existing)) {
    uploaded.push(names.workflowDispatch);
  }
  const world = await uploadInfra(input, {
    name: names.workflow,
    script: input.scripts.workflow,
    flags: WORKFLOW_COMPATIBILITY_FLAGS,
    bindings: [
      { type: 'plain_text', name: WORKFLOW_PROJECT_NAME_BINDING, text: names.project },
      { type: 'service', name: WORKFLOW_DISPATCH_BINDING, service: names.workflowDispatch },
      ...namespaceBindings(),
    ],
    migrations: await firstMigration(
      input,
      names.workflow,
      Object.values(WORKFLOW_NAMESPACE_CLASSES),
    ),
  });
  if (world) {
    uploaded.push(names.workflow);
  }
  return uploaded;
}

/** The World of the project's workflows, as a deploy or a rollback keeps it told of the project. */
export interface WorkflowWorld {
  /**
   * Let runs start on a deployment, with the dispatcher bound to its workflow Function among these
   * Workers first; nothing to do for a build without workflows.
   */
  open(
    bundle: Pick<DeploymentBundle, 'deploymentId' | 'functions'>,
    workers: Iterable<string>,
  ): Promise<void>;
  /**
   * Say which deployment visitors are served by, which is where a run asked for on the latest goes.
   * A failure is said, and stops nothing: they are served by it either way.
   */
  tellLive(deploymentId: string): Promise<void>;
  /** Let no more runs start on a deployment, and say what it still has to finish. */
  retire(deploymentId: string): Promise<DeploymentStanding>;
  /** Bind the dispatcher to the workflow Functions among these Workers, and to no other. */
  dispatchTo(workers: Iterable<string>): Promise<void>;
}

/** For a project that has none: nothing to tell, and nothing to finish. */
export const NO_WORLD: WorkflowWorld = {
  open: () => Promise.resolve(),
  tellLive: () => Promise.resolve(),
  retire: () => Promise.resolve({ unfinishedRuns: 0, retired: true }),
  dispatchTo: () => Promise.resolve(),
};

/** What the World answered of a deployment; nothing for any other answer. */
function standingOf(answer: unknown): DeploymentStanding | undefined {
  if (typeof answer !== 'object' || answer === null) {
    return undefined;
  }
  const unfinishedRuns: unknown = Reflect.get(answer, 'unfinishedRuns');
  const retired: unknown = Reflect.get(answer, 'retired');
  return typeof unfinishedRuns === 'number' && typeof retired === 'boolean'
    ? { unfinishedRuns, retired }
    : undefined;
}

/**
 * The World of the project's workflows, through the deploy agent, which is bound to it where the
 * account has it (`openAgent`).
 */
export function workflowWorld(
  input: WorldInput & { readonly agent: Pick<AgentClient, 'call'> },
): WorkflowWorld {
  if (!input.existing.has(input.names.workflow)) {
    return NO_WORLD;
  }
  const tell = (path: string, deploymentId: string): Promise<Response | undefined> => {
    const init = {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deploymentId }),
    };
    return input.agent.call('POST', path, init);
  };
  return {
    open: async ({ deploymentId, functions }, workers) => {
      if (functions.workflow !== undefined) {
        await dispatchTo(input, workers);
        await tell(AGENT_PATHS.registerDeployment, deploymentId);
      }
    },
    tellLive: async (deploymentId) => {
      try {
        await tell(AGENT_PATHS.makeDeploymentLive, deploymentId);
      } catch (error) {
        console.warn(
          `upwind: warning: the World of the project's workflows was not told that ${deploymentId} is live, so a run started on the latest deployment goes to the one before: ${error instanceof Error ? error.message : String(error)}; the next deploy tells it`,
        );
      }
    },
    retire: async (deploymentId) => {
      const response = await tell(AGENT_PATHS.retireDeployment, deploymentId);
      const standing = standingOf(await response?.json());
      if (standing === undefined) {
        // Taken for a deployment with nothing left, it would cost it the code its runs go on with.
        throw new Error(
          `the deploy agent did not say whether ${deploymentId} has workflow runs to finish`,
        );
      }
      return standing;
    },
    dispatchTo: async (workers) => {
      await dispatchTo(input, workers);
    },
  };
}
