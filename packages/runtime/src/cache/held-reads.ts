import type { Validity } from '@stayingupwind/core/cache';
import { withDeadline } from '@stayingupwind/core/util';

import { type LaterData, readNewerData } from './data.ts';
import type { HeldValue } from './held-writes.ts';
import type { DataReach, DataReadRequest } from './host.ts';
import type { OfAge } from './revalidations.ts';
import type { CacheRuntime, DataMemo } from './runtime.ts';

/**
 * A value of the data cache as a read holds it, and the later one a read that found it stale or
 * expired takes in its place where the host keeps one nearer than its read (`readNewerData`).
 */

/** What a read the host answered found, as a held value. */
export function heldIn(memo: DataMemo): HeldValue | undefined {
  return memo.kind === 'found'
    ? {
        entry: memo.response.entry,
        bytes: memo.bytes,
        invalidation: memo.response.invalidation,
        revision: memo.response.dependencyRevision,
      }
    : undefined;
}

/**
 * How long the judgement of a later value — its tags brought up to date — is waited for, past the
 * read of it (`readNewerData`): past it the value first read is answered, as it would have been.
 */
const LATER_JUDGED_WITHIN_MS = 200;

/** `judge` of `value`, given up past `LATER_JUDGED_WITHIN_MS`. */
function judgedInTime(weighing: Weighing, value: HeldValue): Promise<Validity> {
  return withDeadline(weighing.judge(value), LATER_JUDGED_WITHIN_MS, 'a later data value judged');
}

/** How far each state keeps a value from being answered; `unknown` is answered as `fresh` is. */
const SEVERITY: Readonly<Record<Validity, number>> = { fresh: 0, unknown: 0, stale: 1, expired: 2 };

/** A value of the key as a read holds it, and how it stands. */
interface Judged {
  readonly held: HeldValue;
  readonly validity: Validity;
}

/** How a value of the key is judged, and how what the isolate holds of it is read again. */
export interface Weighing {
  readonly judge: (held: HeldValue) => Promise<Validity>;
  /** What the isolate holds of the key now: a write of it still out, or what the host keeps. */
  readonly reread: () => Promise<HeldValue | undefined>;
  /** How far a later value is asked for (`CacheHost.getNewerData`): anywhere, where left out. */
  readonly reach?: DataReach;
}

/**
 * What the isolate holds of the key now, judged afresh; `undefined` — a miss — for none, or for
 * none that could be read or judged: never the value something overtook.
 */
async function heldNow(weighing: Weighing): Promise<Judged | undefined> {
  try {
    const now = await weighing.reread();
    return now === undefined
      ? undefined
      : { held: now, validity: await judgedInTime(weighing, now) };
  } catch {
    return undefined;
  }
}

/** A later value read and judged, and how to keep it (`readNewerData`). */
interface Candidate {
  readonly later: LaterData;
  readonly judged: Judged;
}

/**
 * The value read, or a later one the host keeps nearer than its read (`readNewerData`) where that
 * one stands no worse — asked only of a value the read found stale or expired: a host whose reads
 * are cached answers with the value a later write replaced for as long as its cache keeps it, and
 * each isolate that judged it so would compute again what another has written.
 *
 * A host can answer with the nearest value it keeps first — a copy beside its reads — that was
 * written before an invalidation the read already knows of, while a later one stands further off.
 * So where the later value stands no better than stale, one past it is asked for too, once, as a
 * probe that moves nothing of the key until it is kept: where it cannot be read whole or judged in
 * time, or stands worse than the first, the first is kept as it would have been. Where something
 * overtook the value kept — a write of the key this isolate began since the first was asked for, or
 * a read that found one later still — none is answered with: what the isolate holds of the key now
 * is, judged afresh, and a miss where it holds none (`undefined`).
 */
export async function laterIfAny(
  runtime: CacheRuntime,
  request: DataReadRequest,
  read: Judged,
  weighing: Weighing,
): Promise<Judged | undefined> {
  const laterThan = async (from: Judged, probing: boolean): Promise<Candidate | undefined> => {
    const { held, validity } = from;
    if (SEVERITY[validity] === SEVERITY.fresh || held.revision === undefined) {
      return undefined;
    }
    const expired = validity === 'expired';
    const later = await readNewerData(runtime, request, held.revision, {
      probing,
      expired,
      reach: weighing.reach,
    });
    const value = later === undefined ? undefined : heldIn(later.memo);
    if (later === undefined || value === undefined) {
      return undefined;
    }
    let again: Validity;
    try {
      again = await judgedInTime(weighing, value);
    } catch {
      // The later value could not be judged, or not in time: the one held is answered as it would
      // have been.
      return undefined;
    }
    return SEVERITY[again] > SEVERITY[validity]
      ? undefined
      : { later, judged: { held: value, validity: again } };
  };
  // Past a value that is an answer as it stands, the key's floor is not to move for a later one that
  // is then not taken: the reads after this one would miss what the host goes on answering with.
  const first = await laterThan(read, weighing.reach !== undefined);
  if (first === undefined) {
    return read;
  }
  // The data center holds one copy of a key: nothing past the one it answered is asked of it.
  const past = weighing.reach === undefined ? await laterThan(first.judged, true) : undefined;
  const kept = past ?? first;
  if (!first.later.standing()) {
    return heldNow(weighing);
  }
  return kept.later.keep() ? kept.judged : heldNow(weighing);
}

/**
 * How long a read of a value that may be served as it stands waits for the data center's later one,
 * its lookup, its bytes and its judgement together (`laterInDataCenter`).
 */
const IN_DATA_CENTER_WITHIN_MS = 50;

/**
 * The value read, past its `revalidate` and served stale as it stands, or the later one the
 * Function's own data center holds: what another isolate there has computed again since, which a
 * host whose reads are cached goes on hiding behind the value it replaced. Without it, each isolate
 * of the data center would serve the old value once more, and compute it again itself.
 *
 * It is asked for nowhere further off, and no more than `IN_DATA_CENTER_WITHIN_MS` waited — its tags
 * brought up to date within that too, as any value's are: the value read is an answer already, and
 * the render it is for may not have sent its first byte. A later value that comes after that is
 * remembered for the reads after this one. Where a write overtook the look and left nothing to
 * answer with, the value read is still served, as it would have been with no look: a miss there
 * would have it computed again in front of the render.
 */
async function laterInDataCenter(
  runtime: CacheRuntime,
  request: DataReadRequest,
  read: Judged,
  weighing: Weighing,
): Promise<Judged> {
  const look = laterIfAny(runtime, request, read, { ...weighing, reach: 'data-center' });
  try {
    const later = await withDeadline(
      look,
      IN_DATA_CENTER_WITHIN_MS,
      'a later data value in the data center',
    );
    return later ?? read;
  } catch {
    return read;
  }
}

/**
 * The `use cache` value read, or a later one in its place: wherever the host keeps one, past a value
 * its tags made stale or expired (`laterIfAny`), and in the data center alone past one that only its
 * age makes stale (`laterInDataCenter`). Its age is `ofAge`'s to say; left out, it is not asked.
 */
export async function laterUseCache(
  runtime: CacheRuntime,
  request: DataReadRequest,
  read: Judged,
  { ofAge, ...weighing }: Weighing & { readonly ofAge: OfAge | undefined },
): Promise<Judged | undefined> {
  const { held, validity } = read;
  if (
    ofAge === undefined ||
    SEVERITY[validity] !== SEVERITY.fresh ||
    ofAge(held, validity) !== 'stale'
  ) {
    return laterIfAny(runtime, request, read, weighing);
  }
  const judge = async (value: HeldValue): Promise<Validity> =>
    ofAge(value, await weighing.judge(value));
  return laterInDataCenter(
    runtime,
    request,
    { held, validity: 'stale' },
    { judge, reread: weighing.reread },
  );
}
