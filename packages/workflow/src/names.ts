import { worldError } from './failures.ts';
import { WORKFLOW_RUN_ID } from './protocol.ts';

/**
 * The names and ids a call carries, held to bounds before anything is written: none is empty, and
 * none past the 255 bytes Vercel holds a workflow's name, a step's and a hook's token to (Workflow
 * Pricing and Limits). A stream's name, a queue's and an idempotency key may be 1,024. Each is kept
 * in a row a page reads many of, or in the key of one, and an application could otherwise make every
 * one of them as large as an event.
 */

const NAME_BYTES = 255;
const LONG_NAME_BYTES = 1024;

const encoder = new TextEncoder();

function within(value: string, bytes: number): boolean {
  return value !== '' && encoder.encode(value).byteLength <= bytes;
}

/** Whether a hook token is one the World could hold: none past the bound ever was. */
export function holdableToken(token: string): boolean {
  return within(token, NAME_BYTES);
}

/** A name or an id, of `NAME_BYTES` at most. */
export function requireName(what: string, value: unknown): asserts value is string {
  if (typeof value !== 'string' || !within(value, NAME_BYTES)) {
    throw worldError(`${what} is a string of 1 to ${String(NAME_BYTES)} bytes`, {
      status: 400,
      code: 'NAME_INVALID',
    });
  }
}

/** The same, for one an event may leave out. */
export function requireNameIfGiven(what: string, value: unknown): void {
  if (value !== undefined) {
    requireName(what, value);
  }
}

/** A run's id, in the form the SDK gives one: what the run's object is named by. */
export function requireRunId(runId: unknown): asserts runId is string {
  if (typeof runId !== 'string' || !WORKFLOW_RUN_ID.test(runId)) {
    throw worldError('A run id is the SDK’s: letters, digits, `_` and `-`, 128 at most', {
      status: 400,
      code: 'ID_INVALID',
    });
  }
}

function requireLongName(what: string, value: unknown): asserts value is string {
  if (typeof value !== 'string' || !within(value, LONG_NAME_BYTES)) {
    throw worldError(`${what} is a string of 1 to ${String(LONG_NAME_BYTES)} bytes`, {
      status: 400,
      code: 'NAME_INVALID',
    });
  }
}

export function requireStreamName(name: unknown): asserts name is string {
  requireLongName('A stream’s name', name);
}

export function requireQueueName(name: unknown): asserts name is string {
  requireLongName('A queue’s name', name);
}

export function requireIdempotencyKey(key: unknown): void {
  if (key !== undefined) {
    requireLongName('An idempotency key', key);
  }
}
