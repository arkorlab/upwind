import type { WorkflowEnv } from '../../src/env.ts';
import type { WorkflowHookToken } from '../../src/hooks/token-object.ts';
import type { WorkflowProject } from '../../src/project/project-object.ts';
import type {
  WORKFLOW_HOOK_TOKEN_BINDING,
  WORKFLOW_PROJECT_BINDING,
  WORKFLOW_RUN_BINDING,
} from '../../src/protocol.ts';
import type { WorkflowRun } from '../../src/run/run-object.ts';

declare global {
  namespace Cloudflare {
    /** What the suites' Miniflare binds (`vitest.workers.config.mts`): the World's environment. */
    interface Env extends Omit<
      WorkflowEnv,
      | typeof WORKFLOW_HOOK_TOKEN_BINDING
      | typeof WORKFLOW_PROJECT_BINDING
      | typeof WORKFLOW_RUN_BINDING
    > {
      readonly [WORKFLOW_RUN_BINDING]: DurableObjectNamespace<WorkflowRun>;
      readonly [WORKFLOW_HOOK_TOKEN_BINDING]: DurableObjectNamespace<WorkflowHookToken>;
      readonly [WORKFLOW_PROJECT_BINDING]: DurableObjectNamespace<WorkflowProject>;
    }
  }
}
