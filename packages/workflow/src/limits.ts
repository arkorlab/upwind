import { DAY_MS, HOUR_MS, MINUTE_MS } from './time.ts';

/**
 * What one run may hold, and for how long.
 */

/**
 * The most an event or a queued message may carry: a SQLite row of a Durable Object holds 8 MB, and
 * the World's own fields ride in it beside the payload. What the SDK writes of a value is what counts,
 * and it writes bytes as base64: a step may answer with 5.9 MB of them.
 */
export const MAX_PAYLOAD_BYTES = 7_900_000;

/** What of a queued message is not its run's input: the run's id, and its trace context. */
const BESIDE_PAYLOAD_BYTES = 65_536;
/**
 * The most a queued message may carry, which is more than an event may. A run's first turn carries the
 * run's `run_created` data again (`runInput`): one refused where that event was taken would leave the
 * run made, and never run.
 */
export const MAX_MESSAGE_BYTES = MAX_PAYLOAD_BYTES + BESIDE_PAYLOAD_BYTES;

/**
 * The most one write's chunks to a stream may come to together. Each is cut into rows, so it is the
 * write as a whole that is held to something: half of what one RPC message may carry.
 */
export const MAX_STREAM_WRITE_BYTES = 16_000_000;

/**
 * How long a run is kept once it has ended, then deleted with everything it holds. It is also as long
 * as a hook may ask to be kept past its run (`minRetention`), since it is the run that says whose the
 * hook's token is: hence the minute, for a workflow whose clock is ahead of the World's.
 */
export const RUN_RETENTION_DAYS = 30;
export const RUN_RETENTION_MS = RUN_RETENTION_DAYS * DAY_MS + MINUTE_MS;

/**
 * How old a run's id may be for a start with a hook to make the run still: a day, as the SDK has it.
 * Its start is answered the same until then, however often it is sent.
 */
export const START_MAX_AGE_MS = DAY_MS;

/**
 * How long an object that never came to hold a run is kept: a health check's, a lost start's, or a
 * refused one's, for which it has to last past the last time that start may be sent again. Hence the
 * minute, for an id given by a clock that is ahead of the World's.
 */
export const WITHOUT_RUN_RETENTION_MS = START_MAX_AGE_MS + MINUTE_MS;

/** How long a run may stand made with nothing queued to start it. */
export const START_GRACE_MS = HOUR_MS;

/** The events the runtime is told a run may hold: it fails a run that reaches them. */
export const MAX_EVENTS_PER_RUN = 25_000;
/**
 * Writes past that ceiling the World still takes: the runtime's failure of the run is itself a write,
 * and others are in flight as it is made. Past this many more, a write is refused outright, all but
 * the run's end (`refuseFull`, in `run/machine.ts`).
 */
export const EVENTS_PAST_CEILING = 100;

/**
 * The bytes a run's object holds before it takes nothing but the run's end: 9 GB of the 10 one may
 * hold on a paid plan, past which every write fails, the one that would end the run with them.
 */
export const MAX_RUN_BYTES = 9_000_000_000;

/**
 * The streams a run may hold. They are listed whole (`streams.list` takes no pages), and a name may
 * be 1,024 bytes: ten thousand come to ten megabytes, within what one RPC message carries.
 */
export const MAX_STREAMS_PER_RUN = 10_000;
