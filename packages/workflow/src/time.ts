/** Durations, and the `Date`s the Workflow SDK's entities are typed with. */

export const SECOND_MS = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
export const MINUTE_MS = SECONDS_PER_MINUTE * SECOND_MS;
export const HOUR_MS = MINUTES_PER_HOUR * MINUTE_MS;
export const DAY_MS = HOURS_PER_DAY * HOUR_MS;

/** A moment as the SDK's runs, steps, hooks and waits carry one. */
export function dateOf(ms: number): Date {
  // eslint-disable-next-line unicorn/prefer-temporal -- Temporal is not available in the Workers runtime, and the SDK's entities are typed with `Date`.
  return new Date(ms);
}

/** Epoch milliseconds of a moment the SDK handed over as a `Date`, or as the text one becomes. */
export function msOf(value: Date | string): number {
  // eslint-disable-next-line unicorn/prefer-temporal -- Temporal is not available in the Workers runtime.
  return value instanceof Date ? value.getTime() : Date.parse(value);
}

/**
 * A date an event names as the SDK takes one — a `Date`, or the text or the number it is made of — as
 * the `Date` the SDK's entities carry; the event itself is kept as it was sent.
 */
export function eventDate(value: unknown): Date | undefined {
  if (value instanceof Date) {
    return value;
  }
  if (typeof value === 'number') {
    return dateOf(value);
  }
  return typeof value === 'string' ? dateOf(msOf(value)) : undefined;
}
