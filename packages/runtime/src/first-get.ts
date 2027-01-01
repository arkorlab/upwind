import { answerFromPublishing, type Want, withOutcome } from './answers.ts';
import { nowMs } from './cache/clock.ts';
import { type CurrentLookup, currentGeneration, entryIdOf, finishLookup } from './cache/current.ts';
import { sharedFirstGet } from './cache/first-lease.ts';
import { answeringAtOnce } from './cache/publishing.ts';
import { foundPrivateRoute } from './dynamic-misses.ts';
import type { GenerationSource } from './generation-source.ts';
import type { PartialFallbackJob as Job } from './partial-fallback.ts';

/**
 * The first GET can already have ended before its lease comes back. Do not queue
 * the next GET behind a second read of the same missing record. A partial read,
 * an actual generation or a known invalidation still takes the ordinary path.
 */
export async function initialLookup(
  job: Job,
  source: GenerationSource,
  want: Want,
): Promise<CurrentLookup | Response> {
  const {
    runtime,
    input,
    target: { descriptor, handler },
  } = job;
  if (descriptor.kind !== 'app-route' || source.onMiss !== 'render')
    return currentGeneration(runtime, descriptor, nowMs(), input.waitUntil);
  const key = await entryIdOf(runtime, descriptor);
  const memo = runtime.recordMemo.peek(key);
  if (
    input.scopeInvalidated !== true &&
    !runtime.recordReads.has(key) &&
    !foundPrivateRoute(runtime, descriptor)
  ) {
    const own = answeringAtOnce(runtime, 'miss', key);
    if (own?.needsCurrentPull === true && (memo === undefined || memo.value === null)) {
      const answer = await answerFromPublishing(input, handler, own.render, want);
      if (answer !== undefined) {
        sharedFirstGet(runtime, own);
        return withOutcome(answer, 'busy');
      }
    }
    // A recent complete scope index can rule out a trip to KV for an
    // unseen path. Check the data center for a newer winner as on any miss.
    if (
      memo === undefined &&
      !runtime.tags.knowsOfInvalidation &&
      !runtime.publishing.has(key) &&
      runtime.host.absentFromScope?.(key, runtime.holdMs) === true
    )
      return finishLookup(runtime, { entryId: key, pack: null, validity: undefined, now: nowMs() });
  }
  return currentGeneration(runtime, descriptor, nowMs(), input.waitUntil);
}
