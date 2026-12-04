import {
  decodeGenerationPack,
  kvGenerationKey,
  MAX_TIERED_RECORD_BYTES,
  publicDocumentRecordDeadline,
  verifyGenerationPack,
  type DecodedGenerationPack,
} from '@stayingupwind/core/cache';

import type { EdgeHost, TieredRecordCopy, TieredRecordTarget } from '../edge-host.ts';
import { keptReadsOut } from '../preview/storage.ts';
import type { EdgeContext } from '../strategies/context.ts';
import { isInvalidated } from './condemned.ts';
import { RECORD_READ_BUDGET_MS } from './document-record-prefetch.ts';
import { adoptDecoded, type Decoded } from './generation-adoption.ts';
import type { GenerationKey, GenerationLoad, Read } from './generation-hold.ts';
import { transportableIds } from './generation-identities.ts';
import { beginTieredBudget, tieredCompetitors } from './tiered-budget.ts';

const abandoned = new WeakSet<ExecutionContext>();

/** An abandoned route can still occupy its KV, copy and shell connections. */
export function disallowTieredRead(edge: EdgeContext): void {
  if (edge.extendedRecordCopies === true && edge.host.tieredRecordCopies !== undefined)
    abandoned.add(edge.ctx);
}

type Host = NonNullable<EdgeHost['tieredRecordCopies']>;
interface Routed {
  readonly pathname: string;
  readonly signal: AbortSignal;
  readonly shell: Promise<unknown> | undefined;
}

export interface VerifiedTieredRecord {
  readonly decoded: Decoded;
  readonly until: number;
  readonly bytes: ArrayBuffer;
}

function currentCopy(
  copy: TieredRecordCopy | undefined,
  revision: number | undefined,
  now: number,
): copy is TieredRecordCopy {
  return (
    copy !== undefined &&
    revision !== undefined &&
    Number.isSafeInteger(revision) &&
    revision >= 0 &&
    copy.revision === revision &&
    Number.isSafeInteger(copy.until) &&
    copy.until > now &&
    copy.bytes.byteLength <= MAX_TIERED_RECORD_BYTES
  );
}

export async function acceptTiered(
  edge: EdgeContext,
  read: Read,
  candidate: VerifiedTieredRecord,
): Promise<GenerationLoad | undefined> {
  const { pack } = candidate.decoded;
  const { revision } = pack.header;
  const current = () =>
    edge.runtime.now() < candidate.until &&
    !isInvalidated(edge.runtime.memory, pack, edge.app?.deploymentId);
  const adopted = await adoptDecoded(edge, read, candidate.decoded, {
    origin: { kind: 'copy', revision, extendedOnly: true },
    byteLength: candidate.bytes.byteLength,
    wanted: current,
  });
  if (adopted.kind === 'behind')
    return {
      kind: 'generation',
      pack: adopted.held.pack,
      source: 'memory',
      lookupMs: edge.runtime.now() - read.startedAt,
    };
  if (adopted.kind === 'adopted' && current())
    return {
      kind: 'generation',
      pack: adopted.pack,
      source: 'tiered-cache',
      lookupMs: adopted.readAt - read.startedAt,
    };
  return undefined;
}

/** One foreground read. No subrequest starts until the middleware and the local copy have answered. */
export class TieredDocumentRead {
  readonly #route = Promise.withResolvers<Routed | undefined>();
  readonly #controller = new AbortController();
  #selected: Routed | undefined;
  readonly #edge: EdgeContext;
  readonly #host: Host;
  readonly #target: TieredRecordTarget;

  constructor(edge: EdgeContext, host: Host, target: TieredRecordTarget) {
    beginTieredBudget(edge.ctx);
    this.#edge = edge;
    this.#host = host;
    this.#target = target;
  }

  selected(pathname: string, signal: AbortSignal, shell: Promise<unknown> | undefined): void {
    this.#selected = { pathname, signal, shell };
    this.#route.resolve(this.#selected);
  }

  cancel(): void {
    this.#route.resolve(undefined);
    this.#controller.abort();
  }

  async candidate(edge: EdgeContext): Promise<VerifiedTieredRecord | undefined> {
    try {
      const route = await this.#route.promise;
      if (route === undefined || this.#controller.signal.aborted || route.signal.aborted) return;
      // The native KV read is already running. Release both build-shell connections before the
      // tier GET and the authority RPC (including its DO call), leaving room for resume.
      if (route.shell !== undefined) await route.shell;
      const pending = tieredCompetitors(edge.ctx);
      if (pending !== undefined) await pending;
      if (
        this.#controller.signal.aborted ||
        route.signal.aborted ||
        abandoned.has(edge.ctx) ||
        keptReadsOut(edge.ctx)
      )
        return;
      const signal = AbortSignal.any([
        route.signal,
        this.#controller.signal,
        AbortSignal.timeout(RECORD_READ_BUDGET_MS),
      ]);

      const [copy, revision] = await Promise.all([
        this.#host.read(this.#target, signal),
        this.#host.currentPublishedRevision(this.#target),
      ]);
      if (signal.aborted || !currentCopy(copy, revision, edge.runtime.now())) return;
      return await this.#verify(copy, route.pathname, signal);
    } catch {
      return undefined;
    }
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

  /** Seed only once a verified KV generation has actually started serving this navigation. */
  served(pack: DecodedGenerationPack): void {
    if (
      this.#selected?.pathname !== pack.header.pathname ||
      pack.html.buffer.byteLength > MAX_TIERED_RECORD_BYTES
    )
      return;
    const until = publicDocumentRecordDeadline(pack, this.#edge.runtime.now());
    if (
      until === undefined ||
      isInvalidated(this.#edge.runtime.memory, pack, this.#target.deploymentId)
    )
      return;
    this.#edge.ctx.waitUntil(this.#fill(pack.header.revision, until));
  }

  async #fill(revision: number, until: number): Promise<void> {
    try {
      await this.#host.fill(this.#target, revision, until);
    } catch {
      // A missed cache fill can be retried by a later navigation.
    }
  }
}

export function tieredDocumentRead(
  edge: EdgeContext,
  key: GenerationKey,
): TieredDocumentRead | undefined {
  if (
    edge.extendedRecordCopies !== true ||
    edge.privateDelivery ||
    edge.validated ||
    edge.app === undefined ||
    edge.host.tieredRecordCopies === undefined ||
    edge.runtime.memory.kvAnswered.has(kvGenerationKey(key.scopeId, key.entryId))
  )
    return;
  return new TieredDocumentRead(edge, edge.host.tieredRecordCopies, {
    projectId: edge.projectId,
    deploymentId: edge.app.deploymentId,
    ...key,
  });
}
