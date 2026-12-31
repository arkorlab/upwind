import type {
  HookTokenCalls,
  ObjectNamespace,
  ProjectCalls,
  RunCalls,
  TokenOwner,
  WORKFLOW_DISPATCH_BINDING,
  WORKFLOW_HOOK_TOKEN_BINDING,
  WORKFLOW_PROJECT_BINDING,
  WORKFLOW_PROJECT_NAME_BINDING,
  WORKFLOW_RUN_BINDING,
} from './protocol.ts';

/**
 * What the World's objects ask of each other, beside what a deployment asks of them
 * (`protocol.ts`), and what the Worker that holds them is bound to.
 */

/** A start as the project's object is asked to let it in: the run, listed from then on. */
export interface RunStart {
  readonly runId: string;
  readonly workflowName: string;
  readonly deploymentId: string;
}

/** A run's status as its object last changed it, `revision` counting the changes. */
export interface RunReport extends RunStart {
  readonly status: string;
  readonly revision: number;
}

/** What became of a run that was let in: it stands, it ended, or it never came to be. */
export type RunStanding = 'unfinished' | 'ended' | 'absent';

export interface RunObject extends RunCalls {
  /** Whether the run holds this hook under this token, which decides a claim left behind. */
  hookState(hookId: string, token: string): Promise<'held' | 'gone' | 'unknown'>;
  standing(): Promise<RunStanding>;
}

/** Who holds a token once it was asked for: the one that asked, or the hook that had it. */
export type TokenClaim =
  | { readonly kind: 'claimed' }
  | { readonly kind: 'held'; readonly owner: TokenOwner };

export interface HookTokenObject extends HookTokenCalls {
  claim(claimant: TokenOwner): Promise<TokenClaim>;
  takeOver(claimant: TokenOwner, stale: TokenOwner, gone: boolean): Promise<TokenClaim>;
  release(holder: TokenOwner): Promise<void>;
}

export interface ProjectObject extends ProjectCalls {
  /** Let a run start on its deployment, or refuse it for a deployment that takes none. */
  admit(start: RunStart): Promise<boolean>;
  report(report: RunReport): Promise<void>;
  /** Take a run off the list, as its object deletes itself. */
  forget(runId: string): Promise<void>;
  /** Whether the deployment is one the project holds: live, or kept for its unfinished runs. */
  holds(deploymentId: string): Promise<boolean>;
}

/** The Worker's bindings, as a deploy uploads it with them. */
export interface WorkflowEnv {
  readonly [WORKFLOW_PROJECT_NAME_BINDING]: string;
  readonly [WORKFLOW_DISPATCH_BINDING]: Pick<Fetcher, 'fetch'>;
  readonly [WORKFLOW_RUN_BINDING]: ObjectNamespace<RunObject>;
  readonly [WORKFLOW_HOOK_TOKEN_BINDING]: ObjectNamespace<HookTokenObject>;
  readonly [WORKFLOW_PROJECT_BINDING]: ObjectNamespace<ProjectObject>;
}
