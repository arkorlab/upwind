import type { RouteEntry } from '@stayingupwind/core/manifest';
import { METADATA_WITHHELD_HEADER } from '@stayingupwind/core/paas';
import {
  defersMetadata,
  sandboxBlocksRecovery,
  wantsBlockingMetadata,
} from '@stayingupwind/core/request';
import type { ContinuationHandle } from '@stayingupwind/host/delivery';

import { tierSupersedes } from '../memory/tiered-revisions.ts';
import type { ShellLoadResult } from '../strategies/shell-loader.ts';
import type { ServedGeneration } from './document-delivery.ts';
import { USER_AGENT_HEADER } from './document-headers.ts';
import type { followResume } from './document-upstream.ts';
import type { DocumentInput } from './document.ts';
import { abandonShellRead, withShellAccounting } from './observer.ts';
import type { PassthroughWait } from './passthrough.ts';
import { dispatchesMade } from './upstream.ts';

/**
 * The documents the edge hands to the application's Worker whole rather than compose itself
 * (`handleDocument`): each through the request's own passthrough (`DocumentInput.passthrough`),
 * counted under the route it was classified as.
 */

const HEAD_RESUMED = 'head-resumed';

/**
 * A `HEAD` of a document a resume completes. What its headers are is decided by the part the
 * resume renders — a redirect, a cookie — which only the application knows: a `GET` here goes out
 * under the shell's status before that part is rendered, and learns of such a part only from the
 * resume it splices, which a `HEAD` would never run. Next.js answers a `HEAD` as it answers the
 * `GET`, so the application answers it, as it answered every `HEAD` before they were classified
 * with `GET`.
 *
 * Told what the `GET` would tell it, where the edge withholds the record in hand from the visitor
 * (`withheldHint`): that `GET` goes to the Function whole (`delegateDeferredMetadata`), and a `HEAD`
 * the Function answered from the record it selects itself — the class's shell, where the edge had a
 * member's own — would say other than the `GET` does. Nothing of the shell is read for it.
 *
 * Told nothing of a partial fallback, whose record in hand is not the one its `GET` is judged by:
 * the `GET` is answered from the member's completed shell where this isolate holds one
 * (`composePartialFallback`), which a `HEAD` does not look for, and from the fallback only where it
 * holds none. The Function selects the completion, or the fallback, as that `GET` does, and judges
 * the one it selects itself (`withheldOf`).
 */
export function headToApplication(input: DocumentInput): Promise<Response> {
  const { middleware, entry } = input;
  const told =
    entry.partialFallback === undefined ? withheldHint(input, input.generation) : undefined;
  return told === undefined
    ? input.passthrough(HEAD_RESUMED, middleware, entry.pathname)
    : input.passthrough(HEAD_RESUMED, middleware, entry.pathname, { told });
}

/** Give back an undispatched regeneration ask before handing unusable metadata to the Function. */
export function delegateCorruptDocument(
  input: DocumentInput,
  shellLookup: Promise<ShellLoadResult>,
): Promise<Response> {
  (input.generation?.onAbandoned ?? input.onBuildAbandoned)?.();
  if (input.generation !== undefined) {
    input.edge.ctx.waitUntil(shellLookup);
    return input.passthrough('shell-corrupt', input.middleware, input.entry.pathname);
  }
  const accounted = withShellAccounting(input);
  abandonShellRead(accounted.edge, shellLookup);
  return accounted.passthrough('shell-corrupt', input.middleware, input.entry.pathname);
}

/**
 * Hand the document to the application's Worker for the request's reason, as nothing of it is to
 * go out from here: the regeneration asked for beside its resume is given back first, since no
 * resume goes out for it to ride beside, and the shell read is left to finish, into memory.
 */
function delegateWhole(
  input: DocumentInput,
  reason: string,
  shellLookup: Promise<ShellLoadResult>,
  told?: Readonly<Record<string, string>>,
): Promise<Response> {
  const { edge, entry } = input;
  // Handed on as every other document is where nothing is told beside it.
  const waited: [] | [PassthroughWait] = told === undefined ? [] : [{ told }];
  (input.generation?.onAbandoned ?? input.onBuildAbandoned)?.();
  if (input.generation !== undefined) {
    // generationShell is a synthetic view of metadata already read, not another backend lookup.
    edge.ctx.waitUntil(shellLookup);
    return input.passthrough(reason, input.middleware, entry.pathname, ...waited);
  }
  const accounted = withShellAccounting(input);
  abandonShellRead(accounted.edge, shellLookup);
  return accounted.passthrough(reason, input.middleware, entry.pathname, ...waited);
}

/**
 * What the Function is told of a document withheld from a visitor the list names: that the edge
 * withheld one, whichever it was (`METADATA_WITHHELD_HEADER`). The record the edge judged — a
 * member's own beside its class's shell, a partial fallback's completed one — may be one the
 * Function would not select for the request, and judge the visitor by the shell it does select.
 */
const WITHHELD: Readonly<Record<string, string>> = { [METADATA_WITHHELD_HEADER]: '1' };

/** What a document's withholding is judged of: the request as it reaches the route, and its route. */
type Judged = Pick<DocumentInput, 'entry' | 'manifest' | 'middleware' | 'request'>;

/**
 * The record a document's withholding is judged by: the generation served — a record, a gate's
 * shell — or none for the build's shell.
 */
type JudgedRecord = Pick<ServedGeneration, 'gate' | 'pack'> | undefined;

/**
 * The stored headers that say whether a document went out without its metadata (`defersMetadata`):
 * a record's own where the Function rendered it, and the route's — the build's prerender, as the
 * manifest recorded it — for the build's shell and for the build's generation alike. The record a
 * host seeds of the build is read past: one seeded before the mark was kept with a shell
 * (`SHELL_RESPONSE_HEADER_ALLOWLIST`) holds the bytes without it, and the manifest that says the
 * routes leave the list's agents to the document is of the same deploy as the route's headers.
 */
function storedHeadersOf(
  entry: RouteEntry,
  record: JudgedRecord,
): Readonly<Record<string, string>> {
  return record === undefined || record.pack.header.source === 'build'
    ? entry.headers
    : record.pack.header.headers;
}

/**
 * Whether the document of `record` is withheld from the visitor: one the application's list names
 * (`htmlLimitedBots`), of a document that went out without its metadata
 * (`x-next-prelude-metadata: 0`), on a deployment whose routes leave the list's agents to the stored
 * document (`htmlLimitedBotPrerenders`, Next.js 16.5). The one judgement every handoff of such a
 * document makes — of a `GET` (`delegateDeferredMetadata`), and of a `HEAD` the Function answers
 * (`headToApplication`) — so that what the Function is told of a `HEAD` is what it is told of the
 * `GET`.
 *
 * Asked in that order, so that an ordinary visitor costs a look at the manifest and one at headers
 * already in hand, and the list is run only of a document that went out without its metadata: on a
 * deployment that sets the field, no navigation is judged by the list on its way in
 * (`blockingMetadataReason`), nor for its route's `bypassFor`, which no longer holds the list. The
 * agent judged is the one the request reaches the route with, as the middleware left it. A gate's
 * shell is not asked: a visitor the list names never reaches one (`crawledWhole`).
 *
 * On a deployment without the field — a build before 16.5, an adapter or a host before the field —
 * the list's agents never reach a document here: each is passed on on its way in.
 */
function withholdsMetadata(input: Judged, record: JudgedRecord): boolean {
  const { manifest, middleware } = input;
  if (
    manifest.htmlLimitedBotPrerenders !== true ||
    !defersMetadata(storedHeadersOf(input.entry, record)) ||
    record?.gate !== undefined
  ) {
    return false;
  }
  const headers =
    middleware?.kind === 'continue' ? middleware.requestHeaders : input.request.headers;
  return wantsBlockingMetadata(headers.get(USER_AGENT_HEADER), manifest);
}

/**
 * What the Function is told beside a request whose document the edge withholds from the visitor
 * (`withholdsMetadata`), or `undefined` where it withholds nothing.
 */
function withheldHint(
  input: Judged,
  record: JudgedRecord,
): Readonly<Record<string, string>> | undefined {
  return withholdsMetadata(input, record) ? WITHHELD : undefined;
}

/**
 * A visitor the document is withheld from (`withholdsMetadata`): the Worker renders the page whole
 * for it, as Next.js's own platform does, and keeps nothing of that render. Of any document the edge
 * would serve — a page's shell resumed or complete, a class shell, a member's own record, a partial
 * fallback — as each is served from here; never of a segment, a payload or a page's data, which no
 * visitor is passed on for.
 */
export function delegateDeferredMetadata(
  input: DocumentInput,
  shellLookup: Promise<ShellLoadResult>,
): Promise<Response> | undefined {
  const told = withheldHint(input, input.generation);
  return told === undefined ? undefined : delegateWhole(input, 'bot', shellLookup, told);
}

/**
 * A request whose final policy blocks recovery must ask the Worker for a whole document. No resume
 * goes out for its regeneration ask to ride beside, so the ask is given back before the handoff, as
 * for unusable metadata (Sentry): the next request may ask again rather than wait out the cooldown.
 */
export function delegateSandboxedDocument(
  input: DocumentInput,
  complete: boolean,
  headers: Headers,
  shellLookup: Promise<ShellLoadResult>,
): Promise<Response> | undefined {
  if (complete || input.edge.app === undefined) return undefined;
  const middleware = input.middleware?.kind === 'continue' ? input.middleware : undefined;
  // Middleware replaces a same-named response header. Nonce stamping and the remaining response
  // decorations do not change sandbox flags, so this is the policy the browser will enforce.
  const policy =
    middleware?.responseHeaders.get('content-security-policy') ??
    headers.get('content-security-policy');
  if (policy === null || sandboxBlocksRecovery(policy) === undefined) return undefined;
  return delegateWhole(input, 'csp-sandbox', shellLookup);
}

/** An overlapping request may establish a newer revision while the shell or rendering is read. */
export function delegateSupersededDocument(
  input: DocumentInput,
  handle: ContinuationHandle | undefined,
  resume: ReturnType<typeof followResume>,
  storageReads: number,
): Promise<Response> | undefined {
  const selected = input.selectedRecord;
  if (
    selected === undefined ||
    !tierSupersedes(input.edge.runtime.memory, selected, selected.revision)
  )
    return;
  const reason = 'superseded-record';
  const resumeDispatches = handle === undefined ? 0 : dispatchesMade(handle.response);
  if (handle !== undefined) {
    resume.clientLeft();
    handle.abort(reason);
    input.edge.ctx.waitUntil(resume.release());
  }
  return input.passthrough(reason, input.middleware, input.entry.pathname, {
    storageReads,
    resumeDispatches,
    regeneration: input.generation?.detached,
  });
}
