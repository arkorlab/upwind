import { sha256Hex } from '@stayingupwind/core/artifact';

import { freshHeldGeneration } from './current.ts';
import { generationTags } from './generation-tags.ts';
import type { AttemptOutcome } from './host.ts';
import { attemptRequestOf } from './lease.ts';
import { answeringAtOnce, type CompletedRender, settledWithin } from './publishing.ts';
import type { PrepareCommit, RegenerationInput, RegenerationOutcome } from './regenerate.ts';
import type { CacheRuntime, Publishing } from './runtime.ts';

// Yield to response delivery before starting the regional write. A burst of
// readers reusing that render also competes with the upload, commit and local
// Cache API copy. Only a recent burst earns a longer initial yield. Subsequent
// extensions require another reader of this exact render. Never hold a lease
// while yielding, or wait on another request's I/O.
const HANDOFF_MS = 12;
const QUIET_MS = 48;
const RECENT_MS = 1000;
const MAX_YIELD_MS = 250;
const recentlyShared = new WeakMap<CacheRuntime, number>();
const lastRead = new WeakMap<Publishing, number>();

export function sharedFirstGet(runtime: CacheRuntime, own: Publishing): void {
  if (own.leasing === undefined) return;
  const now = performance.now();
  recentlyShared.set(runtime, now);
  lastRead.set(own, now);
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Called inside waitUntil, after the first visitor's complete body is ready. */
export async function yieldFirstWrite(
  runtime: CacheRuntime,
  entryId: string,
  first: CompletedRender,
): Promise<void> {
  if (runtime.holdMs <= 0) return;
  const cap = performance.now() + Math.min(MAX_YIELD_MS, runtime.holdMs);
  // Workers freeze the clock between I/O events. A slow render could
  // spend the whole handoff before the first write even yielded. Give
  // delivery a turn before timing it, still under the original cap.
  await pause(0);
  const now = performance.now();
  const recent = recentlyShared.get(runtime);
  let until = now + (recent !== undefined && now - recent < RECENT_MS ? QUIET_MS : HANDOFF_MS);
  for (;;) {
    const wait = Math.min(cap, until) - performance.now();
    if (wait <= 0) return;
    await pause(wait);
    const own = runtime.publishing.get(entryId);
    if (own?.held !== first.held) return;
    const shared = lastRead.get(own);
    if (shared === undefined) return;
    until = shared + QUIET_MS;
  }
}

/**
 * A first GET has a single complete artifact before its lease is requested.
 * Small ones can travel with that request. A host can still return the ordinary
 * lease for a competing generation, repair, or an older gateway.
 */
export async function requestFirstLease(
  input: RegenerationInput,
  entryId: string | undefined,
  first: CompletedRender,
  prepare: PrepareCommit,
): Promise<AttemptOutcome> {
  const { runtime, target } = input;
  const { render, observedTagRevision, held, at } = first;
  const request = attemptRequestOf(target);
  const body = render.html;
  const limit = runtime.host.maxFirstGetBytes;
  // Only the view from before rendering can vouch for what was read.
  // The pull started alongside publication never advances that revision.
  if (
    entryId === undefined ||
    limit === undefined ||
    body.byteLength === 0 ||
    body.byteLength > limit
  )
    return runtime.host.startAttempt(request);

  const tags = generationTags(target.descriptor, render, entryId, target.isClass);
  const heldTagRevisions = held.of(
    tags.map((tag) => tag.value),
    observedTagRevision,
  );
  const commit = prepare(input, render, {
    at,
    tags,
    observedTagRevision,
    heldTagRevisions,
    uploads: {
      body: { sha256: await sha256Hex(body), byteLength: body.byteLength },
      data: undefined,
      postponed: undefined,
      rsc: undefined,
      segments: new Map(),
    },
  });
  return runtime.host.startAttempt({ ...request, firstGet: { body, commit } });
}

/**
 * A GET can finish before the first pull, or just as a previous one ages
 * out. Check the follower's own pull before taking a competing lease. This
 * never extends the hold or lends a render that missed a mark.
 */
export async function checkFirstLease(
  { runtime, target }: RegenerationInput,
  {
    kept,
    entryId,
    askedAt,
    synced,
  }: {
    readonly kept: Publishing;
    readonly entryId: string;
    readonly askedAt: number;
    readonly synced: Promise<boolean>;
  },
): Promise<RegenerationOutcome | undefined> {
  if (
    target.reason !== 'miss' ||
    target.replaces !== null ||
    (kept.render.html.byteLength === 0 && !runtime.tags.syncedWithinHold(kept.observedAt)) ||
    runtime.tags.syncedWithinHold(askedAt) ||
    !(await settledWithin(synced, false))
  )
    return undefined;
  const current = freshHeldGeneration(runtime, entryId);
  if (current !== undefined) return { kind: 'superseded', current };
  const own = answeringAtOnce(runtime, target.reason, entryId);
  if (own === undefined) return undefined;
  sharedFirstGet(runtime, own);
  return { kind: 'busy', publishing: own.render, published: own.published };
}
