import { MAX_PAYLOAD_BYTES, MAX_STREAM_WRITE_BYTES } from './limits.ts';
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

const BAD_REQUEST = 400;
const GONE = 410;
const CONFLICT = 409;
const TOO_LARGE = 413;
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

/** A hook's token asked for with a run that was to start with it, and held by another run's hook. */
export function hookConflict(token: string, conflictingRunId: string): WorldRefusalError {
  return new WorldRefusalError({
    name: 'HookConflictError',
    message: `Hook token "${token}" is already in use by another workflow (run "${conflictingRunId}")`,
    token,
    conflictingRunId,
  });
}

export function worldError(
  message: string,
  options: { readonly status: number; readonly code?: string; readonly reason?: string },
): WorldRefusalError {
  return new WorldRefusalError({ name: 'WorkflowWorldError', message, ...options });
}

/** More than the World keeps of one thing: a status the SDK does not try again. */
function tooLarge(message: string): WorldRefusalError {
  return worldError(message, { status: TOO_LARGE, code: 'PAYLOAD_TOO_LARGE' });
}

export function eventTooLarge(bytes: number): WorldRefusalError {
  return tooLarge(
    `An event of at least ${String(bytes)} bytes is past the ${String(MAX_PAYLOAD_BYTES)} one may carry here: keep a value this large in storage of its own, such as R2, and pass on where it is`,
  );
}

export function messageTooLarge(): WorldRefusalError {
  return tooLarge('A queued message is past the size one may be');
}

export function streamWriteTooLarge(): WorldRefusalError {
  return tooLarge(
    `A stream write of more than ${String(MAX_STREAM_WRITE_BYTES)} bytes is past what one may carry`,
  );
}

/**
 * Why no run is ever made of a start that asks for a hook with it: the SDK's own reasons, and none
 * for one that was cancelled, which it has no word for.
 */
type StartRejection = 'expired' | 'invalid' | 'ordinary_run' | 'token_mismatch';

/** A start with a hook that is refused for good: the copy of it in the queue is not tried again. */
export function startRejected(message: string, reason?: StartRejection): WorldRefusalError {
  return worldError(message, {
    status: BAD_REQUEST,
    code: 'START_HOOK_ADMISSION_REJECTED',
    ...(reason !== undefined && { reason }),
  });
}

/** What cancelling a start that has made no run yet is answered with: none comes of it any more. */
export function startCancelled(runId: string): WorldRefusalError {
  return worldError(`Workflow run "${runId}" was cancelled before it was made`, {
    status: CONFLICT,
    code: 'START_HOOK_CANDIDATE_CANCELLED',
  });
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
