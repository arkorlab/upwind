import type { HookTokenObject, ProjectObject, RunObject, WorkflowEnv } from './env.ts';
import {
  objectOf,
  projectObjectOf,
  WORKFLOW_HOOK_TOKEN_BINDING,
  WORKFLOW_PROJECT_BINDING,
  WORKFLOW_RUN_BINDING,
} from './protocol.ts';

/** The World's objects, by what names them, as they ask each other. */

export function runStub(env: WorkflowEnv, runId: string): RunObject {
  return objectOf(env[WORKFLOW_RUN_BINDING], runId);
}

export function tokenStub(env: WorkflowEnv, token: string): HookTokenObject {
  return objectOf(env[WORKFLOW_HOOK_TOKEN_BINDING], token);
}

export function projectStub(env: WorkflowEnv): ProjectObject {
  return projectObjectOf(env[WORKFLOW_PROJECT_BINDING]);
}
