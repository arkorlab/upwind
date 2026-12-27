import type { AnyEventRequest } from '@workflow/world';

import { requireAttributeChanges, requireAttributeEventSize } from './attributes.ts';
import { encode, encodedSize } from './codec.ts';
import { type EventData, eventDataOf } from './events.ts';
import { startRejected, worldError } from './failures.ts';
import { MAX_PAYLOAD_BYTES, RUN_RETENTION_DAYS, RUN_RETENTION_MS } from './limits.ts';
import { holdableToken, requireName, requireNameIfGiven } from './names.ts';
import { msOf, SECOND_MS } from './time.ts';

/**
 * A write as `events.create` hands it over, held to what the World keeps before any of it is
 * written: an event of a type this World takes, with what that type needs, and nothing in it past a
 * bound. The SDK's own values — a run's id, a step's, an input it serialized — meet all of this; what
 * it guards is the run's rows, which take no write once one of them has grown past what SQLite holds.
 */

/** What an event of each type names, beside its payload. */
interface Requirement {
  /** Whether it is about a step, a hook or a wait, and so names one. */
  readonly correlated?: true;
  /** The strings its data has to hold. */
  readonly names?: readonly string[];
  /** Whether it has data at all. */
  readonly data?: true;
}

/**
 * The events a run's writers send. The rest the SDK knows are not here, and are refused: what a World
 * writes itself (`hook_conflict`, `noop`), and what only a World of a later specification keeps (its
 * rate limits and its locks), which the SDK does not send one that says it speaks version 8.
 */
const REQUIREMENTS: ReadonlyMap<string, Requirement> = new Map<string, Requirement>([
  ['attr_set', { data: true }],
  ['hook_created', { correlated: true, data: true, names: ['token'] }],
  ['hook_disposed', { correlated: true }],
  ['hook_received', { correlated: true, data: true }],
  ['run_cancelled', {}],
  ['run_completed', { data: true }],
  ['run_created', { data: true, names: ['deploymentId', 'workflowName'] }],
  ['run_failed', { data: true }],
  ['run_started', {}],
  ['step_completed', { correlated: true, data: true }],
  ['step_created', { correlated: true, data: true, names: ['stepName'] }],
  ['step_failed', { correlated: true, data: true }],
  ['step_retrying', { correlated: true, data: true }],
  ['step_started', { correlated: true }],
  ['wait_completed', { correlated: true }],
  ['wait_created', { correlated: true, data: true }],
]);

/** Names any event may carry, whichever it needs. */
const NAMES = ['deploymentId', 'workflowName', 'stepName', 'errorCode', 'token'] as const;
/** The dates an event may name, each a moment the World keeps. */
const DATES = ['retryAfter', 'resumeAt', 'tokenRetentionUntil'] as const;
/** The last moment of the year 9999: the last an ISO 8601 date writes in four digits. */
const LATEST_DATE_MS = msOf('9999-12-31T23:59:59.999Z');

const EXECUTION_CONTEXT_BYTES = 2048;
/** The World offers no encryption; a key an SDK sends all the same is a few hundred bytes. */
const ENCRYPTION_KEY_BYTES = 4096;

const encoder = new TextEncoder();

function refused(message: string, code: string): Error {
  return worldError(message, { status: 400, code });
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The moment an event names: a `Date`, or the text or the number of one. */
function momentOf(value: unknown): number {
  return typeof value === 'number' ? value : msOf(value as Date | string);
}

/** Whether a date an event names is of these years. */
function nameable(value: unknown): boolean {
  const ms = momentOf(value);
  return ms >= 0 && ms <= LATEST_DATE_MS;
}

function requireDates(eventData: EventData): void {
  for (const field of DATES) {
    const value = eventData[field];
    if (value !== undefined && !nameable(value)) {
      throw refused(`An event's ${field} is a date of the years 1970 to 9999`, 'DATE_OUT_OF_RANGE');
    }
  }
}

/** What a run's row keeps beside its names: its attributes, its context and its key. */
function requireRunFields(eventData: EventData): void {
  const { attributes, encryptionPublicKey, executionContext } = eventData;
  if (attributes !== undefined) {
    if (!isRecord(attributes)) {
      throw refused('A run’s attributes are an object of strings', 'ATTRIBUTES_INVALID');
    }
    requireAttributeChanges(
      Object.entries(attributes).map(([key, value]) => ({ key, value: value as string })),
      { existing: {}, allowReserved: eventData['allowReservedAttributes'] === true },
    );
  }
  if (
    encryptionPublicKey !== undefined &&
    (typeof encryptionPublicKey !== 'string' || encryptionPublicKey.length > ENCRYPTION_KEY_BYTES)
  ) {
    throw refused(
      `A run's encryption key is a string of ${String(ENCRYPTION_KEY_BYTES)} characters at most`,
      'ENCRYPTION_KEY_INVALID',
    );
  }
  if (
    executionContext !== undefined &&
    (!isRecord(executionContext) ||
      encoder.encode(JSON.stringify(executionContext)).byteLength > EXECUTION_CONTEXT_BYTES)
  ) {
    throw refused(
      `A run's execution context is an object of ${String(EXECUTION_CONTEXT_BYTES)} bytes at most`,
      'EXECUTION_CONTEXT_TOO_LARGE',
    );
  }
}

function requireChanges(eventData: EventData): void {
  const changes = eventData['changes'];
  if (!Array.isArray(changes) || changes.some((change) => !isRecord(change))) {
    throw refused('An `attr_set` carries the changes it makes', 'ATTRIBUTES_INVALID');
  }
  requireAttributeEventSize(eventData);
  requireAttributeChanges(changes, {
    existing: {},
    allowReserved: eventData['allowReservedAttributes'] === true,
  });
}

const TOO_LONG = `A hook is kept for ${String(RUN_RETENTION_DAYS)} days at most (\`minRetention\`)`;

/** Whether a hook may ask to be kept until then: no longer than its run is, once it has ended. */
function mayBeKept(hook: EventData): boolean {
  const until = hook['tokenRetentionUntil'];
  return until === undefined || momentOf(until) <= Date.now() + RUN_RETENTION_MS;
}

/**
 * The hook a start asks for with its run (`start-hook.ts`), refused under a code of its own: the one
 * that has the SDK give up on the start for good, and on the copy of it in the queue.
 */
function requireStartHook(startHook: unknown): void {
  const hook = isRecord(startHook) ? startHook : {};
  const { token } = hook;
  if (typeof token !== 'string' || !holdableToken(token)) {
    throw startRejected('A start’s hook names its token, a string of 1 to 255 bytes', 'invalid');
  }
  if (!mayBeKept(hook)) {
    throw startRejected(TOO_LONG, 'invalid');
  }
}

function requireEventData(eventType: string, requirement: Requirement, eventData: EventData): void {
  const { names = [] } = requirement;
  for (const name of names) {
    requireName(`The ${name} of a ${eventType}`, eventData[name]);
  }
  for (const name of NAMES) {
    requireNameIfGiven(`The ${name} of a ${eventType}`, eventData[name]);
  }
  requireDates(eventData);
  requireRunFields(eventData);
  if (eventType === 'attr_set') {
    requireChanges(eventData);
  }
  if (eventType === 'wait_created' && eventData['resumeAt'] === undefined) {
    throw refused('A wait names when it is over (`resumeAt`)', 'DATE_OUT_OF_RANGE');
  }
  if (!mayBeKept(eventData)) {
    throw refused(TOO_LONG, 'RETENTION_TOO_LONG');
  }
  if (eventData['startHook'] !== undefined) {
    requireStartHook(eventData['startHook']);
  }
}

/**
 * A row past what SQLite holds would fail with words of its own, once part of the write was made,
 * and the SDK would take that for a fault to try again rather than a refusal.
 */
function requireEventSize(data: EventData): void {
  const size = encodedSize(encode(data));
  if (size > MAX_PAYLOAD_BYTES) {
    throw worldError(
      `An event of ${String(size)} bytes is past the ${String(MAX_PAYLOAD_BYTES)} one may carry here: keep a value this large in storage of its own, such as R2, and pass on where it is`,
      { status: 413, code: 'PAYLOAD_TOO_LARGE' },
    );
  }
}

/** The event a write asks for, as it was sent, or the refusal of one this World does not take. */
export function eventRequestOf(data: unknown): AnyEventRequest {
  const eventType = isRecord(data) ? data['eventType'] : undefined;
  const requirement = typeof eventType === 'string' ? REQUIREMENTS.get(eventType) : undefined;
  if (requirement === undefined || typeof eventType !== 'string' || !isRecord(data)) {
    throw refused(`"${String(eventType)}" is not an event this World takes`, 'EVENT_UNSUPPORTED');
  }
  if (requirement.correlated === true) {
    requireName(`The correlation id of a ${eventType}`, data['correlationId']);
  } else {
    requireNameIfGiven(`The correlation id of a ${eventType}`, data['correlationId']);
  }
  const eventData = eventDataOf(data);
  if (eventData === undefined ? requirement.data === true : !isRecord(eventData)) {
    throw refused(`A ${eventType} carries its data (\`eventData\`)`, 'EVENT_INVALID');
  }
  if (eventData !== undefined) {
    requireEventData(eventType, requirement, eventData);
  }
  requireEventSize(data);
  // As it was sent: a field this World does not know is the SDK's to find in its log again.
  return data as unknown as AnyEventRequest;
}

/**
 * A queued message's delay, in seconds: a moment an alarm can be set for, or none. `NaN` or
 * `Infinity` would make a message that never falls due, and that answers every repeat under its key.
 */
export function requireDelay(delaySeconds: unknown, now: number): number {
  if (delaySeconds === undefined || delaySeconds === null) {
    return 0;
  }
  if (
    typeof delaySeconds !== 'number' ||
    !Number.isFinite(delaySeconds) ||
    now + delaySeconds * SECOND_MS > LATEST_DATE_MS
  ) {
    throw refused('A queued message’s delay is a number of seconds', 'DELAY_INVALID');
  }
  return Math.max(0, delaySeconds) * SECOND_MS;
}
