import { type Encoded, encode, encodedSize } from './codec.ts';
import { worldError } from './failures.ts';
import { MAX_PAYLOAD_BYTES } from './limits.ts';

/**
 * What the World reads of a message the SDK queues (`queue()`): which run it is for, and whether it
 * may reach an object that holds no run yet. The client reads the first too, to know which object to
 * send a message to.
 */

const PAYLOAD_TOO_LARGE = 413;

type Message = Readonly<Record<string, unknown>>;

function recordOf(message: unknown): Message | undefined {
  return typeof message === 'object' && message !== null ? (message as Message) : undefined;
}

/** A health check's message, which no run is behind: the stream it answers on is kept on its own. */
export function isHealthCheck(message: unknown): boolean {
  const record = recordOf(message);
  return record?.['__healthCheck'] === true && typeof record['correlationId'] === 'string';
}

/** The run a queued message is for, or the stand-in a health check's stream is kept under. */
export function routingRunId(message: unknown): string | undefined {
  const record = recordOf(message);
  if (isHealthCheck(message)) {
    return `wrun_hc_${String(record?.['correlationId'])}`;
  }
  return typeof record?.['runId'] === 'string' ? record['runId'] : undefined;
}

/**
 * The run a first turn would make: `start()` queues it beside the `run_created` it sends, carrying
 * the run's input in case that write fails (`runInput`), and the SDK's handler makes the run from it
 * then. Nothing for any other message.
 */
export function runInputOf(message: unknown): Message | undefined {
  return recordOf(recordOf(message)?.['runInput']);
}

/**
 * What a queued message may carry beyond what an event may. A run's first turn carries the run's
 * `run_created` data again (`runInput`), beside the run's id and its trace context: one refused where
 * that event was taken would leave the run made, and never run.
 */
const QUEUED_BEYOND_EVENT_BYTES = 65_536;

/**
 * A queued message as the run's queue keeps it, in the form an event is kept in, its byte arrays apart and
 * as they are: measured as an event is, rather than as base64 text a third larger than the input the
 * run's `run_created` was taken with.
 */
export function queuedPayload(message: {
  readonly queueName: string;
  readonly message: unknown;
  readonly deploymentId: string;
}): Encoded {
  const payload = encode(message);
  if (encodedSize(payload) > MAX_PAYLOAD_BYTES + QUEUED_BEYOND_EVENT_BYTES) {
    throw worldError('A queued message is past the size one may be', {
      status: PAYLOAD_TOO_LARGE,
      code: 'PAYLOAD_TOO_LARGE',
    });
  }
  return payload;
}
