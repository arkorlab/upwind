import { nowMs } from './clock.ts';
import { currentGenerationAfterResponse, freshHeldGeneration } from './current.ts';
import { FirstBody, FirstBodyFullError } from './first-body.ts';
import { yieldFirstWrite } from './first-lease.ts';
import { HeldTags } from './held-tags.ts';
import {
  answeringAtOnce,
  answeringUntilSettled,
  type CompletedRender,
  firstStillCurrent,
} from './publishing.ts';
import type { PublishOutcome, RegenerationInput, RegenerationOutcome } from './regenerate.ts';
import type { CacheRuntime } from './runtime.ts';
import type { StaticRender } from './static-pages.ts';

const SERVER_ERROR = 500;

type Start = (first: CompletedRender) => Promise<RegenerationOutcome>;

/**
 * Only a completed miss can publish the first response. Join the original lookup behind
 * the first bytes, within that read's own lifetime. No second primary read. A failure, an
 * inconclusive copy or a read overtaken by a commit or invalidation leaves the render private.
 */
async function confirmedMiss(input: RegenerationInput, first: CompletedRender): Promise<boolean> {
  const { pendingGet, runtime, target, waitUntil } = input;
  if (pendingGet === undefined) return false;
  const found = await currentGenerationAfterResponse(
    runtime,
    target.descriptor,
    waitUntil,
    pendingGet,
  );
  return (
    found.kind === 'none' &&
    found.newerUnavailable !== true &&
    pendingGet.read.missHeld?.() === true &&
    firstStillCurrent(input, first, pendingGet.entryId)
  );
}

async function leaseFirst(
  input: RegenerationInput,
  start: Start,
  first: CompletedRender,
  entryId: string | undefined,
): Promise<RegenerationOutcome> {
  try {
    // The complete render is ready to send. Give workerd time to deliver it
    // before asking the region. A follower needing a pull checks that render
    // against its own pull before competing for the lease (checkFirstLease).
    if (first.render.html.byteLength > 0) {
      if (
        entryId !== undefined &&
        input.pendingGet === undefined &&
        input.runtime.host.maxFirstGetBytes !== undefined
      ) {
        await yieldFirstWrite(input.runtime, entryId, first);
      } else {
        // A late record can land during rendering. Even the follow-up
        // check for a nearby copy should leave a turn for delivery.
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      }
    }
    if (input.pendingGet !== undefined && !(await confirmedMiss(input, first)))
      return { kind: 'refused', reason: 'the original read did not confirm a miss' };
    return await start(first);
  } catch (error) {
    return { kind: 'failed', render: undefined, error: String(error) };
  }
}

async function publishFirst(
  leasing: Promise<RegenerationOutcome>,
  body: FirstBody,
): Promise<PublishOutcome> {
  try {
    const outcome = await leasing;
    if (outcome.kind === 'accepted') return await outcome.published;
    if (outcome.kind === 'refused' || outcome.kind === 'failed') return outcome;
    return { kind: 'refused', reason: outcome.kind };
  } catch (error) {
    return { kind: 'failed', error: String(error) };
  } finally {
    // A publication still holds its render after eviction from runtime.publishing.
    body.release();
  }
}

/**
 * An unbuilt static GET with no record used to render for every request. Keep its first byte
 * independent of the regional lease and tag pull. Only a synthetic static render may be published,
 * under the lease, fencing and supersession checks of any other miss. A tag pull after the render
 * cannot vouch for its reads. Keep its actual starting revision and losses so another request
 * can use these bytes only with a current view that confirms it missed no mark.
 */
export async function firstRoute(
  input: RegenerationInput,
  entryId: string | undefined,
  capture: (held: HeldTags, body: FirstBody) => Promise<StaticRender | 'private-route' | undefined>,
  start: Start,
): Promise<RegenerationOutcome> {
  const body = new FirstBody();
  let publishing = false;
  try {
    const held = new HeldTags();
    const began = performance.now();
    const observedAt = nowMs();
    const observedTagRevision = input.runtime.tags.revision;
    const observedLosses = input.runtime.tags.losses.count;
    let render: StaticRender | 'private-route' | undefined;
    try {
      render = await capture(held, body);
    } catch (error) {
      if (error instanceof FirstBodyFullError) return { kind: 'refused', reason: error.message };
      return { kind: 'failed', render: undefined, error: String(error) };
    } finally {
      held.close();
    }
    // A live-only GET needs the visitor's request even if a concurrent GET published.
    if (render === 'private-route')
      return { kind: 'skipped', render: undefined, privateRoute: true };
    // Another request can win while the handler is reading its data. Prefer that answer before
    // sending any bytes. A remote-only winner can surface later in the lease response, when it
    // is too late to switch bodies. Waiting for that response would gate every miss on the region.
    const { runtime } = input;
    const current = entryId === undefined ? undefined : freshHeldGeneration(runtime, entryId);
    if (current !== undefined) return { kind: 'superseded', current };
    // A committed GET too large to travel back can still be here under the publish budget.
    const winner = answeringAtOnce(runtime, input.target.reason, entryId);
    if (winner !== undefined)
      return { kind: 'busy', publishing: winner.render, published: winner.published };
    if (render === undefined) return { kind: 'skipped', render };
    if (render.status >= SERVER_ERROR) {
      return {
        kind: 'failed',
        render,
        renderFailed: true,
        error: `GET returned ${String(render.status)}`,
      };
    }
    const first = {
      render,
      observedTagRevision,
      observedLosses,
      observedAt,
      held,
      began,
      at: nowMs(),
    };
    const leasing = leaseFirst(input, start, first, entryId);
    const completion = publishFirst(leasing, body);
    publishing = true;
    // A second visitor may have read the whole response before the lease or tag pull arrives.
    // Track the pending lease even then. Only a current view can let the render answer another
    // miss (answeringAtOnce). An unfinished lookup has not established a miss yet.
    const published =
      entryId !== undefined &&
      input.pendingGet === undefined &&
      runtime.publishing.get(entryId) === undefined
        ? answeringUntilSettled(input, undefined, first, {
            key: entryId,
            renderedBeforePull: true,
            leasing,
            published: completion,
          })
        : completion;
    input.waitUntil(published);
    return { kind: 'accepted', render, published };
  } finally {
    if (!publishing) body.release();
  }
}

/** A lease decision ends the overlap. Only a granted lease can offer the render from here on. */
export function stopOfferingFirst(
  runtime: CacheRuntime,
  entryId: string | undefined,
  first: CompletedRender,
): void {
  if (entryId !== undefined && runtime.publishing.get(entryId)?.held === first.held) {
    runtime.publishing.delete(entryId);
  }
}
