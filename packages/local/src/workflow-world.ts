import {
  DISPATCH_ORIGIN_BINDING,
  WORKFLOW_COMPATIBILITY_FLAGS,
  WORKFLOW_DISPATCH_BINDING,
  WORKFLOW_NAMESPACE_CLASSES,
  WORKFLOW_PROJECT_NAME_BINDING,
} from '@stayingupwind/workflow/protocol';

import type { LocalWorker } from './miniflare.ts';

/**
 * The World a stack runs the Workflow SDK on, for a build that uses it (`functions.workflow`): the two
 * Workers a deployment of the project has (`@stayingupwind/workflow`), over objects the stack alone
 * holds. A run goes on for as long as the stack does, through its sleeps and its retries, and is gone
 * with it.
 */

/** The World's Workers, by the name each runs as. */
export const WORLD_WORKERS = {
  world: 'upwind-workflows',
  dispatcher: 'upwind-workflows-dispatch',
} as const;

/** The World's objects, as a Worker beside it is bound to them. */
export const WORLD_OBJECTS: NonNullable<LocalWorker['durableObjects']> = Object.fromEntries(
  Object.entries(WORKFLOW_NAMESPACE_CLASSES).map(([binding, exported]) => {
    const object = { exported, worker: WORLD_WORKERS.world };
    return [binding, object];
  }),
);

/** The World's two Workers, for the one deployment a stack serves. */
export function worldWorkers(
  scripts: { readonly world: LocalWorker; readonly dispatcher: LocalWorker },
  deployment: {
    readonly project: string;
    readonly deploymentId: string;
    /** The Worker its workflow Function runs as. */
    readonly workflow: string;
    /** Where the stack serves the site. */
    readonly origin: string;
  },
): readonly LocalWorker[] {
  return [
    {
      ...scripts.world,
      compatibilityFlags: WORKFLOW_COMPATIBILITY_FLAGS,
      bindings: { [WORKFLOW_PROJECT_NAME_BINDING]: deployment.project },
      services: { [WORKFLOW_DISPATCH_BINDING]: WORLD_WORKERS.dispatcher },
      durableObjects: WORKFLOW_NAMESPACE_CLASSES,
    },
    {
      ...scripts.dispatcher,
      bindings: { [DISPATCH_ORIGIN_BINDING]: deployment.origin },
      services: { [deployment.deploymentId]: deployment.workflow },
    },
  ];
}
