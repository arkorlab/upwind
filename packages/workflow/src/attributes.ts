import { worldError } from './failures.ts';

/**
 * The bounds the Workflow SDK holds a run's attributes to, held here as well, where the run's others
 * are known: `@workflow/world` has the same ones, and `test/attributes.test.ts` holds these to them.
 */

const KEY_CHARACTERS = 256;
const VALUE_BYTES = 256;
const PER_RUN = 64;
const EVENT_BYTES = 8192;
/** What an attribute of the SDK's own begins with: an application's may not. */
const RESERVED_PREFIX = '$';

export interface AttributeChange {
  readonly key: string;
  /** `null` takes the attribute off the run. */
  readonly value: string | null;
}

const encoder = new TextEncoder();

function refused(message: string): Error {
  return worldError(message, { status: 400, code: 'ATTRIBUTES_INVALID' });
}

function requireKey(key: unknown, allowReserved: boolean): void {
  if (typeof key !== 'string' || key === '' || key.length > KEY_CHARACTERS) {
    throw refused(`An attribute's key is 1 to ${String(KEY_CHARACTERS)} characters`);
  }
  if (!allowReserved && key.startsWith(RESERVED_PREFIX)) {
    throw refused(
      `An attribute's key does not begin with "${RESERVED_PREFIX}": those are the SDK's`,
    );
  }
}

function requireValue(value: unknown): void {
  if (value === null) {
    return;
  }
  if (typeof value !== 'string' || encoder.encode(value).byteLength > VALUE_BYTES) {
    throw refused(`An attribute's value is a string of ${String(VALUE_BYTES)} bytes at most`);
  }
}

/** Changes to a run's attributes, held to the bounds beside the ones it has. */
export function requireAttributeChanges(
  changes: readonly AttributeChange[],
  run: { readonly existing: Readonly<Record<string, string>>; readonly allowReserved: boolean },
): void {
  const changed = new Set<string>();
  const kept = new Set(Object.keys(run.existing));
  for (const { key, value } of changes) {
    requireKey(key, run.allowReserved);
    requireValue(value);
    if (changed.has(key)) {
      throw refused(`Attribute "${key}" is changed twice at once`);
    }
    changed.add(key);
    if (value === null) {
      kept.delete(key);
    } else {
      kept.add(key);
    }
  }
  if (kept.size > PER_RUN) {
    throw refused(`A run has ${String(PER_RUN)} attributes at most`);
  }
}

/** An `attr_set`'s whole data, which is kept as it came. */
export function requireAttributeEventSize(eventData: unknown): void {
  if (encoder.encode(JSON.stringify(eventData)).byteLength > EVENT_BYTES) {
    throw refused(`Attributes are set at most ${String(EVENT_BYTES)} bytes at a time`);
  }
}
