import type { WorldFailure, WorldOutcome } from './protocol.ts';

/**
 * A refusal the World answers with, named as the Workflow SDK names it: the SDK tells its errors
 * apart by `name` (`EntityConflictError.is(error)`), and the client builds an error of that name back
 * from what crosses the binding (`WorldFailure`). Thrown inside the World and caught at the edge of
 * every call, where it becomes an outcome.
 */
export class WorldRefusalError extends Error {
  readonly failure: WorldFailure;

  constructor(failure: WorldFailure, options?: ErrorOptions) {
    super(failure.message, options);
    // The SDK's own name travels in `failure`, which is what crosses the binding.
    this.name = 'WorldRefusalError';
    this.failure = failure;
  }
}

const GONE = 410;
const CONFLICT = 409;
const TOO_EARLY = 425;

export function runNotFound(runId: string): WorldRefusalError {
  return new WorldRefusalError({
    name: 'WorkflowRunNotFoundError',
    message: `Workflow run "${runId}" not found`,
    runId,
  });
}

export function entityConflict(message: string): WorldRefusalError {
  return new WorldRefusalError({ name: 'EntityConflictError', message, status: CONFLICT });
}

export function runExpired(message: string, runId: string): WorldRefusalError {
  return new WorldRefusalError({ name: 'RunExpiredError', message, status: GONE, runId });
}

export function tooEarly(message: string, retryAfter: number): WorldRefusalError {
  return new WorldRefusalError({ name: 'TooEarlyError', message, status: TOO_EARLY, retryAfter });
}

/** A hook asked for by its token, or by its id: the SDK's error has the one field for either. */
export function hookNotFound(hookIdOrToken: string): WorldRefusalError {
  return new WorldRefusalError({
    name: 'HookNotFoundError',
    message: 'Hook not found',
    token: hookIdOrToken,
  });
}

export function worldError(
  message: string,
  options: { readonly status: number; readonly code?: string },
): WorldRefusalError {
  return new WorldRefusalError({ name: 'WorkflowWorldError', message, ...options });
}

/** A start, or a message, for a deployment that takes none: never registered, or taken down. */
export function deploymentUnavailable(deploymentId: string): WorldRefusalError {
  return worldError(
    `Deployment "${deploymentId}" takes no workflow runs: it was never deployed, or has been taken down`,
    { status: CONFLICT, code: 'DEPLOYMENT_UNAVAILABLE' },
  );
}

/** A call's answer: its value, or the refusal it ended in. Anything else is a fault, and is thrown. */
export async function outcomeOf<T>(work: () => Promise<T> | T): Promise<WorldOutcome<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    if (error instanceof WorldRefusalError) {
      return { ok: false, failure: error.failure };
    }
    throw error;
  }
}
