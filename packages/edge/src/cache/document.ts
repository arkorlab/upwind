import type { DecodedGenerationPack } from '@stayingupwind/core/cache';
import type { RouteEntry } from '@stayingupwind/core/manifest';
import type { ResolvedPolicy, RuntimeCacheSettings } from '@stayingupwind/host/delivery';

import { type DocumentInput, handleDocument } from '../handlers/document.ts';
import type { MiddlewareOutcome } from '../handlers/middleware.ts';
import { abandonShellRead, withShellAccounting } from '../handlers/observer.ts';
import type { PassthroughWait } from '../handlers/passthrough.ts';
import { keptReadsOut } from '../preview/storage.ts';
import type { EdgeContext } from '../strategies/context.ts';
import { loadShell, type ShellLoadResult } from '../strategies/shell-loader.ts';
import { buildFallbackRefusal } from './build-invalidated.ts';
import { condemnedIn } from './condemned.ts';
import { decideGeneration, type GenerationDecision } from './decision.ts';
import {
  type DocumentRecordHint,
  MAX_PREFETCHED_RECORD_BYTES,
  publicDocumentRecord,
} from './document-record-prefetch.ts';
import { type DocumentRecordSample, sampleDocumentRecord } from './document-record-sample.ts';
import { followRegeneration, readAbsentRecordBehind } from './generation-current.ts';
import { heldGeneration, readReplacementBehind, readServedAgain } from './generation-hold.ts';
import {
  type GenerationKey,
  type GenerationLoad,
  type LoadOptions,
  readGeneration,
} from './generation-loader.ts';
import { memberInHand, type MemberLoad, type MemberRead } from './member.ts';
import {
  allowAnotherAsk,
  type DispatchInput,
  foregroundDocument,
  regenerationHeaders,
  type RegenerationTarget,
  shouldAsk,
  triggerDetached,
} from './regenerate.ts';
import { tieredDocumentRead, type TieredDocumentRead } from './tiered-document.ts';

/**
 * A hosted application's document, served from its runtime cache: the entry's record decides
 * what goes out (`decision.ts`), and the document handler composes it as it composes any shell —
 * from the record's bytes rather than the build's, resumed from the record's state, and with a
 * regeneration asked for behind the response when the record is stale. Nothing here is a read
 * the build's shell would not have cost: the record is the shell. Where this isolate holds nothing
 * of the entry, the build's shell is read beside the record (`startRecordRead`), so that a record
 * that turns out to be none to serve costs the first byte no second read after the first.
 *
 * A record it does not serve — past its expiry or condemned, rendered by the Function in the
 * foreground (`regenerateInFront`), or invalidated with a window and handed to it (`handOn`) — has
 * the record that replaces it read for at the authority behind the response: the requests after it
 * are served a shell first again once this isolate holds that one, not once this data center's KV
 * shows it, which every request until then would otherwise have the Function render.
 *
 * A member of a dynamic route the build did not prerender is answered by the class shell's
 * record. Under `runtimeCache.concreteUpgrade` the member's own record is read beside it
 * (`member.ts`) and answers when it is in hand and one to serve; when there is none, the class
 * shell answers and the Worker is asked, behind the response, to make the member's own — a shell
 * rendered for its parameters — which a later request finds.
 */

/**
 * An entry's record, as a document's read of it starts: what this isolate holds of it, past the
 * hold or not (`generation-hold.ts`), or a read before the first byte — and then the build's shell
 * read beside it.
 */
export interface RecordRead {
  readonly tiered?: TieredDocumentRead | undefined;
  readonly sample?: DocumentRecordSample | undefined;
  readonly load: Promise<GenerationLoad>;
  /**
   * The build's shell, read beside a record this isolate holds nothing of, for a read that ends in
   * the build (`decideGeneration`) — no record, none the edge can read, KV out of reach with
   * nothing held — to find under way rather than start then; one that ends in a record leaves it to
   * finish, into memory. `undefined` beside a record in memory, whose request reads nothing more,
   * and beside a member's own record (`startRecordRead`).
   */
  readonly shell: Promise<ShellLoadResult> | undefined;
}

/** The build's shell of the route, and the strategy it is read with. */
interface BuildShell {
  readonly entry: RouteEntry;
  readonly resolved: ResolvedPolicy<EdgeContext>;
  readonly hint?: Pick<LoadOptions, 'prefetch' | 'localCopy'> | undefined;
}

/**
 * Start a document's read of its record, and of the build's shell beside a record not held — but
 * not beside a member's own record (`runtimeCache.concreteUpgrade`), for which `build` is none: the
 * member's two reads take the shell's two among the six a Worker may have waiting for headers at
 * once, and the shell is read as it was, once the record read has ended in the build.
 */
export function startRecordRead(
  edge: EdgeContext,
  key: GenerationKey,
  settings: RuntimeCacheSettings,
  build: BuildShell | undefined,
): RecordRead {
  const held = heldGeneration(edge, key, settings);
  if (held !== undefined) {
    return { load: Promise.resolve(held), shell: undefined };
  }
  const sample = sampleDocumentRecord(edge, key);
  const tiered = tieredDocumentRead(edge, key, settings, build?.hint?.prefetch);
  if (sample && !tiered && edge.extendedRecordCopies === true) sample.tierSkipped('disabled');
  const options =
    sample === undefined && tiered === undefined
      ? build?.hint
      : { ...build?.hint, documentSample: sample, tiered };
  const load = readGeneration(edge, key, settings, options);
  sample?.observe(load, tiered !== undefined);
  // Nor while reads the request keeps past its answer are still out (`keptReadsOut`): a pointer's
  // refresh, a policy's, the slower of a manifest's two copies. Beside them, the shell's two would
  // take the last of the six requests a Worker may have waiting for headers, which the record's
  // own two, and a middleware's dispatch, need.
  const shell =
    build === undefined || keptReadsOut(edge.ctx)
      ? undefined
      : loadShell(build.entry.shell, build.resolved.shell, edge);
  return { load, shell, sample, tiered };
}

/** A record answers: the build's shell read beside it is left to finish, into memory. */
function abandonShell(edge: EdgeContext, read: RecordRead): void {
  if (read.shell !== undefined) {
    abandonShellRead(edge, read.shell);
  }
}

export interface CachedDocumentInput extends Omit<DocumentInput, 'shellRead' | 'generation'> {
  readonly recordHint?: DocumentRecordHint | undefined;
  readonly key: GenerationKey;
  readonly settings: RuntimeCacheSettings;
  /** The record's read, started ahead of the middleware; `undefined` starts one now. */
  readonly generationRead: RecordRead | undefined;
  /** The member's own record beside the class shell's, when the policy upgrades members. */
  readonly member: MemberRead | undefined;
  /**
   * What answers where the record leaves the document to the build, for a route with no build shell:
   * a member of a class the build made none of, read alone (`ownRecordEntry`). Its record is a
   * member's own, and is regenerated as the member's. Absent for a route whose build shell answers.
   */
  readonly noBuild?: ((recordLookupMs: number) => Promise<Response>) | undefined;
  /**
   * The record read alone (`noBuild`) is the one the member's class completes to
   * (`MemberRoute.keyedBy`), not one of its own: regenerated as itself.
   */
  readonly keyed?: boolean | undefined;
  /** A supplied completion is member-owned even when its build shell remains available. */
  readonly recordMember?: { readonly keyed: boolean } | undefined;
  /** The same completion cooldown used before its entry id was derived. */
  readonly regenerationKey?: string | undefined;
  /** A partial fallback target is refreshed through its authority, never through a KV absence. */
  readonly refreshRecord?: (() => void) | undefined;
  /**
   * Proxy the request to the application's Worker, with what the middleware decided, counted under
   * the route the document was classified as (`route`).
   */
  readonly passthrough: (
    reason: string,
    middleware?: MiddlewareOutcome,
    route?: string,
    waited?: PassthroughWait,
  ) => Promise<Response>;
}

/** A cold record lookup reads the build beside it, except for a member or a HEAD. */
function buildForRead(input: CachedDocumentInput): BuildShell | undefined {
  return input.member === undefined && input.request.method !== 'HEAD' ? input : undefined;
}

/** What is decided about: the loads in hand, the document as far as it is composed. */
interface Decided {
  readonly input: CachedDocumentInput;
  readonly document: DocumentInput;
  readonly now: number;
  readonly member: MemberLoad | undefined;
  /**
   * What the response waited on the records for, whichever answers: the class shell's read, or the
   * member's beside it when that was waited for and took longer (`Server-Timing`'s `rec`).
   */
  readonly recordMs: number;
}

function middlewareOf(input: CachedDocumentInput) {
  return input.middleware?.kind === 'continue' ? input.middleware : undefined;
}

/**
 * What to have regenerated behind the response: the stale record's own regeneration first; the
 * member's upgrade when nothing else is asked for. Nothing behind a `HEAD`, which is answered with
 * the record's headers alone and dispatches nothing — no resume for a regeneration to ride, and no
 * request of its own.
 */
function wantedRegeneration(
  input: CachedDocumentInput,
  decision: Extract<GenerationDecision, { kind: 'serve' }>,
  target: RegenerationTarget,
  upgrade: RegenerationTarget | undefined,
): RegenerationTarget | undefined {
  if (input.request.method === 'HEAD') {
    return undefined;
  }
  return decision.validity === 'stale' ? target : upgrade;
}

/**
 * The record `target` names is served asking for its regeneration: read again behind the response
 * a second on rather than a hold on (`readServedAgain`), and served stale, at the authority as well
 * (`servedStale`). A member's own is read as it was, its absence held (`startMemberRead`).
 */
function readTargetAgain(
  input: CachedDocumentInput,
  target: RegenerationTarget,
  servedStale = false,
): void {
  if (input.refreshRecord !== undefined) {
    input.refreshRecord();
    return;
  }
  const options = { holdAbsence: target.member === true, servedStale };
  readServedAgain(input.edge, target.pack, input.settings, options);
}

/**
 * What follows the regeneration a request asked for of the stale record it served, once the runtime
 * has begun it: the record read for what it publishes (`followRegeneration`). And where it will not
 * begin — the runtime answered without accepting it, or never answered — the read of the authority
 * the request left to that follow-up, made now, as it would have been had the request asked for
 * nothing (`readTargetAgain`). Not for a partial fallback's target, which is read through its own
 * cadence (`refreshRecord`).
 */
function followAsked(
  input: CachedDocumentInput,
  target: RegenerationTarget,
): { readonly begun: () => void; readonly declined: () => void } | undefined {
  if (input.refreshRecord !== undefined) {
    return undefined;
  }
  return {
    begun: () => {
      followRegeneration(input.edge, target.pack, input.settings);
    },
    declined: () => {
      readTargetAgain(input, target, true);
    },
  };
}

function withLearnedRecord(
  input: CachedDocumentInput,
  pack: DecodedGenerationPack,
  target: RegenerationTarget,
  onServed: (() => void) | undefined,
): (() => void) | undefined {
  const hint = input.recordHint;
  if (
    hint === undefined ||
    target.member === true ||
    pack.header.pathname !== input.entry.pathname ||
    pack.html.buffer.byteLength > MAX_PREFETCHED_RECORD_BYTES ||
    !publicDocumentRecord(pack, input.edge.runtime.now())
  )
    return onServed;
  return () => {
    onServed?.();
    try {
      const { pathname, scopeId, entryId, revision } = pack.header;
      hint.verified({ pathname, scopeId, entryId, revision }, pack.html.buffer.byteLength);
    } catch {
      // Optional host observation cannot change which generation is served.
    }
  };
}

function afterDocumentDelivery(
  input: CachedDocumentInput,
  decision: Extract<GenerationDecision, { kind: 'serve' }>,
  target: RegenerationTarget,
): (() => void) | undefined {
  const tiered = input.generationRead?.tiered;
  return tiered !== undefined && decision.source === 'kv' && target.member !== true
    ? () => {
        tiered.delivered(decision.pack);
      }
    : undefined;
}

/** Serve a record fresh or stale; stale, regenerated behind the response. */
function serveRecord(
  decided: Decided,
  decision: Extract<GenerationDecision, { kind: 'serve' }>,
  target: RegenerationTarget,
  upgrade: RegenerationTarget | undefined,
): Promise<Response> {
  const { input, document } = decided;
  const { edge, settings } = input;
  const complete = decision.pack.postponed === undefined;
  // At most once per cooldown, which only a response that asks for something spends.
  const wanted = wantedRegeneration(input, decision, target, upgrade);
  const asked =
    wanted !== undefined && shouldAsk(edge, input.regenerationKey ?? wanted.entryId, settings)
      ? wanted
      : undefined;
  // The stale record's own regeneration, asked for by this request, is followed once the runtime
  // has begun it: beside a resume, once that has ended; asked on its own, as it is answered.
  const followed = asked === target ? followAsked(input, target) : undefined;
  // A document nothing resumes has no request to ask beside: the regeneration is its own, counted
  // in the document's point.
  const detached =
    asked !== undefined && complete
      ? triggerDetached(edge, {
          request: input.request,
          middleware: middlewareOf(input),
          target: asked,
          function: input.entry.function,
          onAccepted: followed?.begun,
          onDeclined: followed?.declined,
        })
      : undefined;
  return handleDocument({
    ...document,
    selectedRecord: decision.pack.header,
    generation: {
      pack: decision.pack,
      validity: decision.validity,
      source: decision.source,
      readBytes: decision.readBytes,
      lookupMs: decided.recordMs,
      member: target.member === true,
      regeneration:
        asked === undefined || complete
          ? undefined
          : regenerationHeaders(edge, 'background', asked),
      detached,
      onAbandoned:
        asked === undefined || complete
          ? undefined
          : allowAnotherAsk(edge, input.regenerationKey ?? asked.entryId),
      onRegenerating: complete ? undefined : followed?.begun,
      onDeclined: complete ? undefined : followed?.declined,
      // Served stale with its own regeneration wanted — asked for by this request, or by one before
      // it within the cooldown — the record is read again a second on, for what that regeneration
      // publishes: once the document is certain to go out from it, and not where it is handed to the
      // application whole instead (`delegateSandboxedDocument`). The authority is read now only for
      // a regeneration asked before: one this request asked for has not begun, and a read now would
      // find nothing of it, where its follow-up reads once it has (`followed`). A member's upgrade,
      // asked beside a fresh record, replaces nothing served here.
      onDelivered: afterDocumentDelivery(input, decision, target),
      onServed: withLearnedRecord(
        input,
        decision.pack,
        target,
        wanted === target
          ? () => {
              readTargetAgain(input, target, asked !== target);
            }
          : undefined,
      ),
    },
  });
}

/**
 * The record that replaces `pack`, which the edge will not serve, read for behind the response: at
 * the authority, a second apart at the most (`readReplacementBehind`); through its own cadence for a
 * partial fallback's target (`refreshRecord`).
 */
function readReplacement(input: CachedDocumentInput, pack: DecodedGenerationPack): void {
  if (input.refreshRecord !== undefined) {
    input.refreshRecord();
    return;
  }
  readReplacementBehind(input.edge, pack, input.settings);
}

/**
 * A record the edge does not serve, handed to the Function for the reason the decision gives. One
 * invalidated with a window (`pack`) is the Function's to serve stale and regenerate, request after
 * request, until this isolate holds the record that replaces it — which this data center's KV
 * would show it only once its 30-second cache and the replacement's propagation are over. So that
 * record is read for as the request is handed on: the read of the authority goes out behind the
 * dispatch (`readCurrentBehind`), and the response waits on nothing of it. Not behind a `HEAD`,
 * behind which no regeneration in the foreground is followed either (`regenerateInFront`).
 */
function handOn(
  input: CachedDocumentInput,
  decision: Extract<GenerationDecision, { kind: 'passthrough' }>,
  waited: PassthroughWait,
): Promise<Response> {
  if (decision.pack !== undefined && input.request.method !== 'HEAD') {
    readReplacement(input, decision.pack);
  }
  return input.passthrough(decision.reason, input.middleware, input.entry.pathname, waited);
}

/**
 * The member's own record answers when it is one to serve or to regenerate; otherwise the class
 * shell's record answers, and the member's is worth asking for when none exists or the one that
 * does cannot be read — not when KV could not be asked, which the class read met too, and not
 * when the read is still under way.
 */
function serveMember(
  decided: Decided,
): { readonly response: Promise<Response> } | { readonly upgrade: boolean } {
  const { input, member } = decided;
  if (member === undefined) {
    return { upgrade: false };
  }
  const decision = decideGeneration(
    member.load,
    decided.now,
    condemnedIn(input.edge.runtime.memory, input.edge.app?.deploymentId),
  );
  switch (decision.kind) {
    case 'serve': {
      const target = { pack: decision.pack, entryId: member.key.entryId, member: true };
      return { response: serveRecord(decided, decision, target, undefined) };
    }
    case 'regenerate': {
      const target = { pack: decision.pack, entryId: member.key.entryId, member: true };
      return { response: regenerateInFront(input, target, decided.recordMs) };
    }
    case 'passthrough': {
      return { response: handOn(input, decision, { recordLookupMs: decided.recordMs }) };
    }
    case 'build': {
      return { upgrade: member.load.kind !== 'unavailable' };
    }
  }
}

/**
 * What follows a regeneration in the foreground once the runtime has answered it, behind the render
 * the response is: where it accepted it, the authority read for what it publishes, as for a stale
 * record's regeneration (`followRegeneration`); where it did not — another render of the entry
 * under way, a later record already the authority's, no answer at all — the authority read for the
 * record that replaces this one now, a second apart at the most (`readReplacementBehind`). Nothing
 * for a partial fallback's target, which is read through its own cadence (`refreshRecord`).
 */
function followInFront(
  input: CachedDocumentInput,
  target: RegenerationTarget,
): Pick<DispatchInput, 'onAccepted' | 'onDeclined'> {
  if (input.refreshRecord !== undefined) {
    return {};
  }
  const { edge, settings } = input;
  return {
    onAccepted: () => {
      followRegeneration(edge, target.pack, settings);
    },
    onDeclined: () => {
      readReplacementBehind(edge, target.pack, settings);
    },
  };
}

/**
 * A record past its expiry, regenerated in the foreground for a `GET`: the response is the render
 * the regeneration writes — or, where that render fails, the page this record holds, which the
 * Function answers kept and marked stale, as Next.js keeps the last page it generated when a
 * revalidation fails; its answer says the regeneration was not accepted, so nothing follows it as
 * one begun (`followInFront`), and the request after it, finding this record still, has it
 * regenerated again. A `HEAD` is the application's instead, as a `HEAD` of a document a
 * resume completes is (`head-expired`): the whole page rendered and published for its headers
 * alone, by every `HEAD` of the route until a `GET` had it regenerated. Nothing is told beside it of
 * the record's metadata (`METADATA_WITHHELD_HEADER`), as nothing is beside the `GET`: the Function
 * judges the render that replaces the record (`answerFromRender`), and the record it keeps.
 */
function regenerateInFront(
  input: CachedDocumentInput,
  target: RegenerationTarget,
  recordLookupMs: number,
): Promise<Response> {
  const waited = { recordLookupMs };
  if (input.request.method === 'HEAD') {
    return input.passthrough('head-expired', input.middleware, input.entry.pathname, waited);
  }
  // The render the response is publishes the record that replaces this one, which every request
  // regenerates in the foreground until the isolate holds that one: KV is read again a second on,
  // where the isolate holds this one (`readTargetAgain`); and, once the runtime has answered, the
  // authority, held or not — a record condemned by an at-once invalidation never is, and KV goes on
  // answering with it for its 30-second cache and more (`followInFront`).
  readTargetAgain(input, target);
  const dispatch = {
    request: input.request,
    middleware: middlewareOf(input),
    target,
    function: input.entry.function,
    ...followInFront(input, target),
  };
  return foregroundDocument(input.edge, dispatch, waited);
}

function buildRecordRefresh(input: CachedDocumentInput, reason: string): (() => void) | undefined {
  if (reason !== 'no-record' || input.request.method !== 'GET') return undefined;
  return () => {
    readAbsentRecordBehind(input.edge, input.key, input.settings);
  };
}

/** A missing record cannot make an immutable build eligible again after its exact invalidation. */
function serveBuild(decided: Decided, read: RecordRead, reason: string): Promise<Response> {
  const { input } = decided;
  if (input.noBuild !== undefined) {
    // The read that found nothing to serve was waited for all the same.
    return input.noBuild(decided.recordMs);
  }
  const refusal = buildFallbackRefusal(input.edge.runtime.memory, input.key, input.entry.cache);
  if (refusal !== undefined) {
    abandonShell(input.edge, read);
    return input.passthrough(refusal, input.middleware, input.entry.pathname, {
      recordLookupMs: decided.recordMs,
    });
  }
  const recordRead = { lookupMs: decided.recordMs, description: reason };
  return handleDocument({
    ...decided.document,
    selectedRecord: input.key,
    recordRead,
    shellRead: read.shell,
    onBuildServed: buildRecordRefresh(input, reason),
  });
}

export async function serveCachedDocument(incoming: CachedDocumentInput): Promise<Response> {
  const read =
    incoming.generationRead ??
    startRecordRead(incoming.edge, incoming.key, incoming.settings, buildForRead(incoming));
  const input = read.shell === undefined ? incoming : withShellAccounting(incoming);
  const { edge, key } = input;
  read.sample?.routed('selected');
  const load = await read.load;
  const memberLoad = await memberInHand(edge, input.member, load);
  // The two reads ran side by side, and a member's read in hand was waited for after the class
  // shell's: the wait is the longer of the two, the member's with its entry's derivation the first
  // time this isolate sees it (`deriveAndRead`).
  const recordMs = Math.max(load.lookupMs, memberLoad?.load.lookupMs ?? 0);
  // Whatever hands the request on from here was held up by the read all the same: a record that
  // sends it on, and a document handed on whole (`document-handoffs.ts`, a shell that cannot be
  // served).
  const waited = { recordLookupMs: recordMs };
  const decided: Decided = {
    input,
    now: edge.runtime.now(),
    recordMs,
    document: {
      headerRules: input.headerRules,
      request: input.request,
      entry: input.entry,
      manifest: input.manifest,
      resolved: input.resolved,
      edge,
      middleware: input.middleware,
      shellRead: undefined,
      generation: undefined,
      passthrough: (reason, middleware, route, more) =>
        input.passthrough(reason, middleware, route, { ...more, ...waited }),
    },
    member: memberLoad,
  };
  const member = serveMember(decided);
  if ('response' in member) {
    abandonShell(edge, read);
    return member.response;
  }
  const decision = decideGeneration(
    load,
    decided.now,
    condemnedIn(edge.runtime.memory, edge.app?.deploymentId),
  );
  if (decision.kind !== 'build') {
    abandonShell(edge, read);
  }
  // A member's record, where there is no class shell, is regenerated as the member's — or as
  // itself, where it is the one the member's keyed class completes to.
  const own =
    input.recordMember === undefined && input.noBuild === undefined
      ? {}
      : { member: true, keyed: input.recordMember?.keyed ?? input.keyed };
  switch (decision.kind) {
    case 'build': {
      return serveBuild(decided, read, decision.reason);
    }
    case 'passthrough': {
      return handOn(input, decision, waited);
    }
    case 'regenerate': {
      const target = { pack: decision.pack, entryId: key.entryId, ...own };
      return regenerateInFront(input, target, decided.recordMs);
    }
    case 'serve': {
      const upgrade =
        memberLoad !== undefined && member.upgrade
          ? { pack: decision.pack, entryId: memberLoad.key.entryId, member: true }
          : undefined;
      const target = { pack: decision.pack, entryId: key.entryId, ...own };
      return serveRecord(decided, decision, target, upgrade);
    }
  }
}
