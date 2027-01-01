import { nowMs } from './clock.ts';
import { freshHeldGeneration } from './current.ts';
import { HeldTags } from './held-tags.ts';
import { answeringAtOnce, answeringUntilSettled, type CompletedRender } from './publishing.ts';
import type { PublishOutcome, RegenerationInput, RegenerationOutcome } from './regenerate.ts';
import type { CacheRuntime } from './runtime.ts';
import type { StaticRender } from './static-pages.ts';

const SERVER_ERROR = 500;

type Start = (first: CompletedRender) => Promise<RegenerationOutcome>;

async function publishFirst(start: Start, first: CompletedRender): Promise<PublishOutcome> {
  try {
    // A call begun while constructing the response still competes with its first bytes in
    // workerd. Give the runtime a turn to send them. An empty answer ends with its headers,
    // so ask for its lease immediately, without waiting for it, ahead of the next request.
    if (first.render.html.byteLength > 0) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    }
    const outcome = await start(first);
    if (outcome.kind === 'accepted') return await outcome.published;
    if (outcome.kind === 'refused' || outcome.kind === 'failed') return outcome;
    return { kind: 'refused', reason: outcome.kind };
  } catch (error) {
    return { kind: 'failed', error: String(error) };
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
  capture: (held: HeldTags) => Promise<StaticRender | Response | undefined>,
  start: Start,
): Promise<RegenerationOutcome> {
  const held = new HeldTags();
  const began = performance.now();
  const observedAt = nowMs();
  const observedTagRevision = input.runtime.tags.revision;
  const observedLosses = input.runtime.tags.losses.count;
  let render: StaticRender | Response | undefined;
  try {
    render = await capture(held);
  } catch (error) {
    return { kind: 'failed', render: undefined, error: String(error) };
  } finally {
    held.close();
  }
  // A Set-Cookie is for this visitor alone. Stream the original response without taking a
  // lease, offering its bytes to another request, or executing the handler a second time.
  if (render instanceof Response)
    return { kind: 'skipped', render: undefined, privateRoute: render };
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
  const completion = publishFirst(start, first);
  // Two requests can both finish rendering before either has a lease. An empty response may
  // already have ended before the tag pull comes back. Keep its status and headers available
  // then too. Only a current view can let either answer another miss (answeringAtOnce).
  const published =
    entryId !== undefined &&
    (first.render.html.byteLength === 0 || runtime.tags.syncedWithinHold(first.at)) &&
    runtime.publishing.get(entryId) === undefined
      ? answeringUntilSettled(input, undefined, first, {
          key: entryId,
          renderedBeforePull: true,
          published: completion,
        })
      : completion;
  input.waitUntil(published);
  return { kind: 'accepted', render, published };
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
