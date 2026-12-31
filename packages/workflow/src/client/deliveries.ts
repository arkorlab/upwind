// eslint-disable-next-line no-restricted-imports, import-x/no-nodejs-modules -- the one way to tell a delivery's deadline to what the SDK calls while it handles it; a Function has it (`nodejs_compat`).
import { AsyncLocalStorage } from 'node:async_hooks';

import type { QueueHandler, World } from '@workflow/world';

import { createLogger, detailOf } from '../logger.ts';
import {
  DELIVERY_ATTEMPT_HEADER,
  DELIVERY_DEADLINE_HEADER,
  DELIVERY_MESSAGE_HEADER,
  DELIVERY_QUEUE_HEADER,
} from '../protocol.ts';
import { dateOf } from '../time.ts';
import { parseTyped } from '../typed-json.ts';

/**
 * The deliveries a workflow Function answers: each is a message of a run's, posted to the SDK's flow
 * route by the run's own object, and the answer says what becomes of it — done with, wanted again
 * after a while, or, for anything but a success, to be tried again (`run/delivery.ts`).
 *
 * Who posted it is not asked. The route is in no Function a visitor's request is handed to, and the
 * Function it is in is reached by the project's dispatcher alone, over a binding.
 */

const BAD_REQUEST = 400;
const FAILED = 500;

/** When the World stops waiting for the delivery being handled. */
const deadlines = new AsyncLocalStorage<number>();

const logger = createLogger();

/** The moment the SDK is to be done by with the delivery it is handling, and nothing outside one. */
export function deliveryDeadline(): Date | undefined {
  const deadline = deadlines.getStore();
  return deadline === undefined ? undefined : dateOf(deadline);
}

/** What the SDK's handler is told of a delivery: `messageId` is of a type the SDK brands. */
type DeliveryMeta = Parameters<QueueHandler>[1];

interface Envelope {
  readonly meta: DeliveryMeta;
  readonly deadline: number;
}

/** What a delivery says of itself; nothing for a request that is no delivery. */
function envelopeOf(headers: Headers): Envelope | undefined {
  const queueName = headers.get(DELIVERY_QUEUE_HEADER);
  const messageId = headers.get(DELIVERY_MESSAGE_HEADER);
  // Each is zero where it is missing, too, which neither ever is.
  const attempt = Number(headers.get(DELIVERY_ATTEMPT_HEADER));
  const deadline = Number(headers.get(DELIVERY_DEADLINE_HEADER));
  if (queueName === null || messageId === null || attempt === 0 || deadline === 0) {
    return undefined;
  }
  const meta = { queueName: decodeURIComponent(queueName), messageId, attempt };
  return { meta: meta as DeliveryMeta, deadline };
}

/** What the handler's result says of the message: when it is wanted again, or that it is done with. */
function answerTo(result: unknown): Response {
  const timeoutSeconds = (result as { readonly timeoutSeconds?: unknown } | undefined)
    ?.timeoutSeconds;
  return Response.json(typeof timeoutSeconds === 'number' ? { timeoutSeconds } : { ok: true });
}

async function handled(
  request: Request,
  { deadline, meta }: Envelope,
  handler: QueueHandler,
): Promise<Response> {
  try {
    const message = parseTyped(await request.text());
    return answerTo(await deadlines.run(deadline, () => handler(message, meta)));
  } catch (error) {
    // Not of the application's code, whose errors the SDK writes to the run: the World could not be
    // reached, or the SDK gave this delivery up.
    const { attempt, messageId } = meta;
    logger.error('workflow delivery failed', { attempt, messageId, detail: detailOf(error) });
    return Response.json({ error: 'the delivery failed' }, { status: FAILED });
  }
}

/** `World.createQueueHandler`: what the SDK's flow route hands its requests to. */
export const createQueueHandler: World['createQueueHandler'] = (prefix, handler) => {
  return async (request) => {
    const envelope = envelopeOf(request.headers);
    return envelope?.meta.queueName.startsWith(prefix) === true
      ? handled(request, envelope, handler)
      : Response.json({ error: 'not a delivery this route takes' }, { status: BAD_REQUEST });
  };
};
