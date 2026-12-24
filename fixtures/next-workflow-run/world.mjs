import { decode, encode } from './wire.mjs';

/**
 * A World whose store and queue are the runner's (`tools/next-matrix/src/workflow-run.ts`): the
 * Workflow SDK's own `@workflow/world-local`, which keeps its runs in a file and so runs beside the
 * Functions rather than in one. Every call of this World is a request to that one through the
 * service binding the runner gives each Function, and what its queue delivers comes back as a
 * request to the flow route, under the headers it sends.
 *
 * What it can do is asked rather than written here: the methods, the protocol it speaks and its
 * capabilities are the SDK release's, and change with it.
 */

/** The binding the runner answers through, by the name it gives it (`WORLD_BINDING` there). */
const WORLD = 'UPWIND_MATRIX_WORLD';
/** Where the runtime publishes the Function's environment, for a host's module to read. */
const FUNCTION_ENV = Symbol.for('arkor.function-env');
const STREAM = 'application/octet-stream';

async function call(method, args) {
  const world = globalThis[FUNCTION_ENV][WORLD];
  const response = await world.fetch(`http://world.next-matrix.test/${method}`, {
    method: 'POST',
    body: encode(args),
  });
  if (response.headers.get('content-type') === STREAM) return response.body;
  const answer = decode(await response.text());
  if (response.ok) return answer.value;
  // The SDK tells its errors apart by name and by what they carry, not by class.
  throw Object.assign(new Error(answer.message), answer);
}

/** A delivery of the queue, handed to the SDK's flow route as every World hands it one. */
function createQueueHandler(_prefix, handler) {
  return async (request) => {
    const { headers } = request;
    const startedAt = headers.get('x-workflow-local-invocation-started-at');
    const result = await handler(decode(await request.text()), {
      queueName: headers.get('x-vqs-queue-name'),
      messageId: headers.get('x-vqs-message-id'),
      attempt: Number(headers.get('x-vqs-message-attempt')),
      deliveryCount: Number(headers.get('x-vqs-message-delivery-count')),
      createdAt: new Date(headers.get('x-vqs-message-created-at')),
      ...(startedAt !== null && { invocationStartedAt: Number(startedAt) }),
    });
    const timeoutSeconds = result?.timeoutSeconds;
    return Response.json(timeoutSeconds === undefined ? { ok: true } : { timeoutSeconds });
  };
}

export async function createWorld() {
  const { specVersion, capabilities, methods } = await call('describe', []);
  // No request but a delivery reaches the workflow Function, so the flow route has none to refuse.
  const world = { specVersion, capabilities, queueAuthMode: 'skip', createQueueHandler };
  for (const method of methods) {
    const [part, name] = method.split('.');
    const forward = (...args) => call(method, args);
    if (name === undefined) world[part] = forward;
    else (world[part] ??= {})[name] = forward;
  }
  return world;
}
