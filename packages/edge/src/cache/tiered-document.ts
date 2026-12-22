import {
  decodeGenerationPack,
  kvGenerationKey,
  MAX_TIERED_RECORD_BYTES,
  publicDocumentRecordDeadline,
  verifyGenerationPack,
  type DecodedGenerationPack,
} from '@stayingupwind/core/cache';
import { withDeadline } from '@stayingupwind/core/util';
import type { RuntimeCacheSettings } from '@stayingupwind/host/delivery';

import type { EdgeHost, TieredRecordCopy, TieredRecordTarget } from '../edge-host.ts';
import { rememberTieredRevision, tieredRevisionOf } from '../memory/tiered-revisions.ts';
import { keptReadsOut } from '../preview/storage.ts';
import type { EdgeContext } from '../strategies/context.ts';
import { isInvalidated } from './condemned.ts';
import {
  type PrefetchedDocumentRecord,
  RECORD_READ_BUDGET_MS,
} from './document-record-prefetch.ts';
import type { DocumentRecordSample } from './document-record-sample.ts';
import { adoptDecoded, copyMaxAgeMs, type Decoded } from './generation-adoption.ts';
import type { GenerationKey, GenerationLoad, Read } from './generation-hold.ts';
import { transportableIds } from './generation-identities.ts';
import type { KvAnswer } from './generation-kv.ts';
import {
  beginTieredBudget,
  tieredCompetitors,
  trackTieredCleanup,
  trackTieredCompetitor,
  waitForTieredFillRoom,
} from './tiered-budget.ts';

const abandoned = new WeakSet<ExecutionContext>();

/** An abandoned route can still occupy its KV, copy and shell connections. */
export function disallowTieredRead(edge: EdgeContext): void {
  if (edge.extendedRecordCopies === true && edge.host.tieredRecordCopies !== undefined)
    abandoned.add(edge.ctx);
}

type Host = NonNullable<EdgeHost['tieredRecordCopies']>;
interface Routed {
  readonly shellOnly: boolean;
  readonly pathname: string;
  readonly signal: AbortSignal;
  readonly shell: Promise<unknown> | undefined;
}

export interface VerifiedTieredRecord {
  readonly decoded: Decoded;
  readonly until: number;
  readonly bytes: ArrayBuffer;
}

function currentCopy(copy: TieredRecordCopy, revision: number | undefined, now: number): boolean {
  return (
    revision !== undefined &&
    Number.isSafeInteger(revision) &&
    revision >= 0 &&
    copy.revision === revision &&
    Number.isSafeInteger(copy.until) &&
    copy.until > now &&
    copy.bytes.byteLength <= MAX_TIERED_RECORD_BYTES
  );
}

/** An unhinted read may recover the generation a previous tier hit proved. Predictions retain
 * their original native fallback as soon as it answers, including predictions discarded by routing.
 */
export function waitForKnownTier(edge: EdgeContext, read: Read, answer: KvAnswer): boolean {
  if (
    answer.kind === 'failed' ||
    edge.documentRecordHint?.candidate !== undefined ||
    read.options.prefetch !== undefined
  )
    return false;
  const floor = tieredRevisionOf(edge.runtime.memory, read.recordKey);
  if (floor === undefined) return false;
  if (answer.kind === 'none') return true;
  const decoded = decodeGenerationPack(new Uint8Array(answer.bytes));
  return decoded.kind === 'ok' && decoded.pack.header.revision < floor;
}

/** A missed or lagging KV read cannot undo the winning tier proof. */
export async function tieredKvUpdate(
  edge: EdgeContext,
  read: Read,
  kv: Promise<KvAnswer>,
  revision: number,
): Promise<KvAnswer | undefined> {
  const answer = await kv;
  if (answer.kind === 'failed') return;
  const decoded =
    answer.kind === 'bytes' ? decodeGenerationPack(new Uint8Array(answer.bytes)) : undefined;
  if (decoded?.kind === 'ok' && decoded.pack.header.revision >= revision) return answer;
  edge.runtime.memory.kvAnswered.delete(read.recordKey);
  return undefined;
}

async function boundedCandidate(
  edge: EdgeContext,
  read: Read,
  tiered: TieredDocumentRead,
): Promise<{ candidate: VerifiedTieredRecord | undefined }> {
  try {
    const candidate = await withDeadline(
      tiered.candidate(edge, read.options.documentSample),
      Math.max(0, RECORD_READ_BUDGET_MS - (edge.runtime.now() - read.startedAt)),
      'tiered document read',
    );
    return { candidate };
  } catch {
    read.options.documentSample?.tierResult('timeout');
    return { candidate: undefined };
  }
}

export async function chooseTiered(
  edge: EdgeContext,
  read: Read,
  kv: Promise<KvAnswer>,
  tiered: TieredDocumentRead,
): Promise<{ candidate: VerifiedTieredRecord | undefined } | { kv: KvAnswer }> {
  const candidate = boundedCandidate(edge, read, tiered);
  const first = await Promise.race([kv, candidate]);
  if ('candidate' in first) return first;
  return waitForKnownTier(edge, read, first) ? candidate : { kv: first };
}

export async function acceptTiered(
  edge: EdgeContext,
  read: Read,
  candidate: VerifiedTieredRecord,
): Promise<GenerationLoad | undefined> {
  const { pack } = candidate.decoded;
  const { revision } = pack.header;
  const current = (): boolean => {
    return (
      edge.runtime.now() < candidate.until &&
      !isInvalidated(edge.runtime.memory, pack, edge.app?.deploymentId)
    );
  };
  const adopted = await adoptDecoded(edge, read, candidate.decoded, {
    origin: { kind: 'copy', revision, extendedOnly: true },
    byteLength: candidate.bytes.byteLength,
    wanted: current,
  });
  if (adopted.kind === 'unusable') return;
  // A concurrent request can replace the held generation or advance the tier floor during adoption.
  const { memory } = edge.runtime;
  const floor = tieredRevisionOf(memory, read.recordKey) ?? -1;
  const confirmed = revision >= floor && current();
  // The authority proof survives even when a newer held response is evicted during adoption.
  if (confirmed) rememberTieredRevision(memory, read.recordKey, revision, edge.runtime.now);
  const held = memory.generations.get(read.recordKey);
  if (
    held !== undefined &&
    held.pack.header.revision > revision &&
    held.pack.header.revision >= floor
  ) {
    return {
      kind: 'generation',
      pack: held.pack,
      source: 'memory',
      lookupMs: edge.runtime.now() - read.startedAt,
    };
  }
  if (!confirmed || adopted.kind !== 'adopted') return;
  if (held !== undefined && held.pack.header.revision < revision)
    memory.generations.delete(read.recordKey);
  return {
    kind: 'generation',
    pack: adopted.pack,
    source: 'tiered-cache',
    lookupMs: adopted.readAt - read.startedAt,
  };
}

/** One foreground read. No subrequest starts until the middleware and the local copy have answered. */
export class TieredDocumentRead {
  readonly #ordinary: PromiseWithResolvers<boolean> | undefined;
  readonly #route = Promise.withResolvers<Routed | undefined>();
  readonly #controller = new AbortController();
  #selected: Routed | undefined;
  readonly #edge: EdgeContext;
  readonly #host: Host;
  readonly #target: TieredRecordTarget;

  constructor(
    edge: EdgeContext,
    host: Host,
    target: TieredRecordTarget,
    prefetch?: PrefetchedDocumentRecord,
  ) {
    if (prefetch !== undefined) this.#ordinary = Promise.withResolvers<boolean>();
    this.#edge = edge;
    this.#host = host;
    this.#target = target;
  }

  async #verify(
    copy: TieredRecordCopy,
    pathname: string,
    signal: AbortSignal,
  ): Promise<VerifiedTieredRecord | undefined> {
    const edge = this.#edge;
    const { scopeId, entryId } = this.#target;
    const decoded = decodeGenerationPack(new Uint8Array(copy.bytes));
    if (decoded.kind !== 'ok') return;
    const { pack } = decoded;
    const { header } = pack;
    if (this.#selected?.shellOnly === true && !resumablePack(pack)) return;
    const until = publicDocumentRecordDeadline(pack, edge.runtime.now());
    if (
      until === undefined ||
      header.scopeId !== scopeId ||
      header.entryId !== entryId ||
      header.pathname !== pathname ||
      header.revision !== copy.revision ||
      !transportableIds(pack) ||
      !(await verifyGenerationPack(pack))
    )
      return;
    const deadline = Math.min(until, copy.until);
    if (
      signal.aborted ||
      deadline <= edge.runtime.now() ||
      isInvalidated(edge.runtime.memory, pack, this.#target.deploymentId)
    )
      return;
    return { decoded, until: deadline, bytes: copy.bytes };
  }

  async #fillWhenIdle(pack: DecodedGenerationPack, requestSignal: AbortSignal): Promise<void> {
    try {
      // waitUntil starts work immediately. Yield the response turn first, then drain native
      // operations, including a losing noncancelable authority RPC and both local-copy confirmations.
      await scheduler.wait(0);
      const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(RECORD_READ_BUDGET_MS)]);
      await withDeadline(
        waitForTieredFillRoom(this.#edge.ctx, signal),
        RECORD_READ_BUDGET_MS,
        'tiered fill capacity',
      );
      if (signal.aborted || abandoned.has(this.#edge.ctx) || keptReadsOut(this.#edge.ctx)) return;
      const until = publicDocumentRecordDeadline(pack, this.#edge.runtime.now());
      if (
        until === undefined ||
        isInvalidated(this.#edge.runtime.memory, pack, this.#target.deploymentId)
      )
        return;
      await this.#host.fill(this.#target, pack.header.revision, until);
    } catch {
      // A missed cache fill can be retried by a later navigation.
    }
  }

  #hasCapacity(edge: EdgeContext, route: Routed, sample?: DocumentRecordSample): boolean {
    if (this.signal.aborted || route.signal.aborted) return false;
    if (!abandoned.has(edge.ctx) && !keptReadsOut(edge.ctx, this.signal)) return true;
    sample?.tierSkipped('capacity');
    return false;
  }

  selected(
    pathname: string,
    signal: AbortSignal,
    shell: Promise<unknown> | undefined,
    shellOnly = false,
  ): void {
    this.#selected = { pathname, signal, shell, shellOnly };
    this.#route.resolve(this.#selected);
  }

  get signal(): AbortSignal {
    return this.#controller.signal;
  }

  ordinaryStarted(): void {
    this.#ordinary?.resolve(true);
  }

  cancel(): void {
    this.#ordinary?.resolve(false);
    this.#route.resolve(undefined);
    this.#controller.abort();
  }

  async candidate(
    edge: EdgeContext,
    sample?: DocumentRecordSample,
  ): Promise<VerifiedTieredRecord | undefined> {
    try {
      const route = await this.#route.promise;
      if (route === undefined || (this.#ordinary !== undefined && !(await this.#ordinary.promise)))
        return;
      this.#controller.signal.throwIfAborted();
      route.signal.throwIfAborted();
      // The native KV read is already running. Release both build-shell connections before the
      // tier GET and the authority RPC (including its DO call), leaving room for resume.
      if (route.shell !== undefined) await route.shell;
      const pending = tieredCompetitors(edge.ctx);
      if (pending !== undefined)
        await withDeadline(pending, RECORD_READ_BUDGET_MS, 'tiered lookup capacity');
      if (!this.#hasCapacity(edge, route, sample)) return;
      const signal = AbortSignal.any([
        route.signal,
        this.#controller.signal,
        AbortSignal.timeout(RECORD_READ_BUDGET_MS),
      ]);

      const [copy, revision] = await Promise.all([
        trackTieredCleanup(edge.ctx, this.#host.read(this.#target, signal)),
        trackTieredCleanup(edge.ctx, this.#host.currentPublishedRevision(this.#target)),
      ]);
      if (signal.aborted) {
        if (!this.signal.aborted) sample?.tierResult('timeout');
        return;
      }
      if (copy === undefined || !currentCopy(copy, revision, edge.runtime.now())) {
        sample?.tierRefused(copy?.bytes.byteLength);
        return;
      }
      const candidate = await this.#verify(copy, route.pathname, signal);
      if (!candidate) sample?.tierResult('verification-failed');
      return candidate;
    } catch {
      if (!this.signal.aborted) sample?.tierResult('failed');
      return undefined;
    }
  }

  /** The foreground has composed the complete response, or its continuation finished successfully. */
  delivered(pack: DecodedGenerationPack): void {
    if (
      this.#edge.documentRecordHint?.candidate?.used === true ||
      this.#selected?.pathname !== pack.header.pathname ||
      (this.#selected.shellOnly && !resumablePack(pack)) ||
      pack.html.buffer.byteLength > MAX_TIERED_RECORD_BYTES
    )
      return;
    this.#edge.ctx.waitUntil(this.#fillWhenIdle(pack, this.#selected.signal));
  }
}

/** Cookie-bearing middleware responses can only reuse an independently checked public prelude. */
function resumablePack(pack: DecodedGenerationPack): boolean {
  return pack.header.kind === 'app-page' && pack.postponed !== undefined;
}

export function tieredDocumentRead(
  edge: EdgeContext,
  key: GenerationKey,
  settings: RuntimeCacheSettings,
  prefetch?: PrefetchedDocumentRecord,
): TieredDocumentRead | undefined {
  if (
    edge.extendedRecordCopies !== true ||
    edge.privateDelivery ||
    edge.validated ||
    edge.app === undefined ||
    edge.host.tieredRecordCopies === undefined ||
    copyMaxAgeMs(edge, settings) <= 0 ||
    edge.runtime.memory.kvAnswered.has(kvGenerationKey(key.scopeId, key.entryId))
  )
    return;
  beginTieredBudget(edge.ctx);
  // Even a prediction rejected by negotiation may still own its KV connection. It cannot
  // supply bytes here; only its native settlement matters for the selected route's capacity.
  const prediction = edge.documentRecordHint?.candidate ?? prefetch;
  if (prediction !== undefined)
    edge.ctx.waitUntil(trackTieredCompetitor(edge.ctx, prediction.settled));
  return new TieredDocumentRead(
    edge,
    edge.host.tieredRecordCopies,
    {
      projectId: edge.projectId,
      deploymentId: edge.app.deploymentId,
      ...key,
    },
    prefetch,
  );
}
