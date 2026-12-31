import type { AnyEventRequest } from '@workflow/world';

import type { Logger } from '../logger.ts';
import {
  DELIVERY_ATTEMPT_HEADER,
  DELIVERY_BUDGET_MS,
  DELIVERY_DEADLINE_HEADER,
  DELIVERY_MESSAGE_HEADER,
  DELIVERY_QUEUE_HEADER,
  DISPATCH_DEPLOYMENT_HEADER,
  DISPATCH_MISSING_HEADER,
} from '../protocol.ts';
import { MINUTE_MS, SECOND_MS } from '../time.ts';
import { stringifyTyped } from '../typed-json.ts';
import type { Delivery } from './queue.ts';

/**
 * A run's message on its way to its deployment's workflow Function: posted to the Function through
 * the project's dispatcher, and what is to be done with the answer.
 */

/** The error code of a run whose deployment was taken down before the run ended. */
export const DEPLOYMENT_RETIRED = 'DEPLOYMENT_RETIRED';
/** The error code of a run whose deliveries were refused, or failed, past every retry. */
export const DELIVERY_FAILED = 'DELIVERY_FAILED';
/** The error code of a run that was made with nothing queued to start it. */
export const START_NOT_QUEUED = 'START_NOT_QUEUED';

const FAILURES: Readonly<Record<string, string>> = {
  [DEPLOYMENT_RETIRED]:
    'The deployment this run was started on was taken down before the run ended.',
  [DELIVERY_FAILED]: 'The workflow Function failed every delivery of this run.',
  [START_NOT_QUEUED]: 'This run was made, but no turn of it was queued to start it.',
};

/** How the SDK marks a value it serialized with `devalue`, which is how it reads a run's error. */
const SERIALIZED = 'devl';

/**
 * The event that ends a run for a reason of the World's own, which the SDK reports as any failure of
 * the run's (`WorkflowRunFailedError`). Its error is a plain string, since what a workflow throws may
 * be anything, and a string is the one value whose serialization is plain JSON.
 */
export function runFailed(errorCode: string): AnyEventRequest {
  const message = JSON.stringify([FAILURES[errorCode] ?? errorCode]);
  return {
    eventType: 'run_failed',
    eventData: { error: new TextEncoder().encode(`${SERIALIZED}${message}`), errorCode },
  } as unknown as AnyEventRequest;
}

/** What a delivery came to. */
export type Answer =
  /** The handler took the message. */
  | { readonly kind: 'taken' }
  /** It took the message, and wants it again after a while. */
  | { readonly kind: 'wanted'; readonly afterMs: number }
  /** It refused the message. */
  | { readonly kind: 'refused' }
  /** Nothing answered: it threw, was stopped, or could not be reached. */
  | { readonly kind: 'unanswered' }
  /** The dispatcher holds no Function of the deployment. */
  | { readonly kind: 'missing' };

/**
 * How long a delivery is waited for: past the time it may run (`DELIVERY_BUDGET_MS`), so that a
 * handler that keeps to it is always heard, and under the fifteen minutes an outstanding request
 * keeps a Durable Object up for.
 */
const WAITED_FOR_MS = DELIVERY_BUDGET_MS + MINUTE_MS / 2;

/** Every retry of a refused delivery waits this long, for the first of them. */
const RETRY_SECONDS = 5;
const RETRY_MS = RETRY_SECONDS * SECOND_MS;
const EVEN_RETRIES = 32;
const LONGEST_RETRY_MINUTES = 15;
const LONGEST_RETRY_MS = LONGEST_RETRY_MINUTES * MINUTE_MS;

/**
 * When a delivery the handler refused is made again: every five seconds for the first 32 of them,
 * then doubling up to a quarter of an hour. The SDK's handler fails the run past 48 deliveries of a
 * message (`MAX_QUEUE_DELIVERIES`), so this is the pace of what it counts, not the limit.
 */
export function retryDelayMs(attempt: number): number {
  return attempt <= EVEN_RETRIES
    ? RETRY_MS
    : Math.min(RETRY_MS * 2 ** (attempt - EVEN_RETRIES), LONGEST_RETRY_MS);
}

/**
 * How long a delivery that nothing answered waits: the Function may still be going, for the half
 * minute a Worker has once its caller is gone, and a second delivery beside it would run its step
 * twice at once.
 */
const UNANSWERED_SECONDS = 45;
const UNANSWERED_RETRY_MS = UNANSWERED_SECONDS * SECOND_MS;

/** Deliveries past which a run is given up on, whose handler never got to fail it itself. */
const MOST_ATTEMPTS = 256;
/** Tries at a deployment's Function that is not there which go a second apart, before the rest. */
const QUICK_MISSES = 5;
/** Tries in a row at one before the project is asked whether the deployment is still there. */
const LONG_MISSES = 12;
/** And at one of a deployment that is, before the run is given up on: two days and more of them. */
const MOST_MISSES = 256;

/** When a message goes again, by what its delivery came to; nothing for one past every try. */
export function againAfterMs(
  answer: 'refused' | 'unanswered' | 'missing',
  delivery: Pick<Delivery, 'attempt' | 'misses'>,
): number | undefined {
  if (answer === 'missing') {
    const misses = delivery.misses + 1;
    if (misses >= MOST_MISSES) {
      return undefined;
    }
    // A deployment is registered a moment before the dispatcher that knows it is everywhere.
    return misses < QUICK_MISSES ? SECOND_MS : retryDelayMs(misses);
  }
  if (delivery.attempt >= MOST_ATTEMPTS) {
    return undefined;
  }
  const after = retryDelayMs(delivery.attempt);
  return answer === 'refused' ? after : Math.max(after, UNANSWERED_RETRY_MS);
}

/** Whether a Function has been missing for long enough to ask whether its deployment still is. */
export function longMissing(delivery: Pick<Delivery, 'misses'>): boolean {
  return delivery.misses + 1 >= LONG_MISSES;
}

/**
 * What a delivery failed of, for the log, where workerd says so. Anything else is an error of
 * the application's, whose words may be about what the run carries: its own Worker's log has them.
 */
function platformDetail(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  return /exceeded|network connection lost|internal error|aborted|timed? ?out/iu.test(message)
    ? message
    : 'the workflow Function threw';
}

/** When the handler wants the message again, in milliseconds; nothing where it is done with it. */
function timeoutOf(text: string): number | undefined {
  try {
    const { timeoutSeconds } = JSON.parse(text) as { readonly timeoutSeconds?: unknown };
    return typeof timeoutSeconds === 'number' && timeoutSeconds >= 0
      ? timeoutSeconds * SECOND_MS
      : undefined;
  } catch {
    // Nothing the queue handler answers, and the message was taken all the same.
    return undefined;
  }
}

function requestOf(delivery: Delivery): Request {
  // The dispatcher knows where the site is served, and puts that in place of this.
  return new Request('https://workflow.invalid/', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [DISPATCH_DEPLOYMENT_HEADER]: delivery.deploymentId,
      [DELIVERY_QUEUE_HEADER]: encodeURIComponent(delivery.queueName),
      [DELIVERY_MESSAGE_HEADER]: delivery.messageId,
      [DELIVERY_ATTEMPT_HEADER]: String(delivery.attempt),
      [DELIVERY_DEADLINE_HEADER]: String(Date.now() + DELIVERY_BUDGET_MS),
    },
    body: stringifyTyped(delivery.message),
    signal: AbortSignal.timeout(WAITED_FOR_MS),
  });
}

/** Post one message to its deployment's workflow Function, and say what came of it. */
export async function deliver(
  dispatcher: Pick<Fetcher, 'fetch'>,
  delivery: Delivery,
  logger: Logger,
): Promise<Answer> {
  const { attempt, deploymentId, messageId } = delivery;
  try {
    const response = await dispatcher.fetch(requestOf(delivery));
    if (response.headers.has(DISPATCH_MISSING_HEADER)) {
      await response.body?.cancel();
      return { kind: 'missing' };
    }
    if (!response.ok) {
      await response.body?.cancel();
      logger.warn('delivery refused', { attempt, messageId, status: response.status });
      return { kind: 'refused' };
    }
    const afterMs = timeoutOf(await response.text());
    return afterMs === undefined ? { kind: 'taken' } : { kind: 'wanted', afterMs };
  } catch (error) {
    logger.warn('delivery unanswered', {
      attempt,
      deploymentId,
      messageId,
      detail: platformDetail(error),
    });
    return { kind: 'unanswered' };
  }
}
