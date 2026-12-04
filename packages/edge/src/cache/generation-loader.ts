import {
  type DecodedGenerationPack,
  decodeGenerationPack,
  kvGenerationKey,
} from '@stayingupwind/core/cache';
import type { RuntimeCacheSettings } from '@stayingupwind/host/delivery';

import { logWarn } from '../observability/logger.ts';
import { inEdgeSpan } from '../observability/spans.ts';
import type { EdgeContext } from '../strategies/context.ts';
import type { RecordBytes } from './cache-body.ts';
import { isInvalidated, transferInvalidations } from './condemned.ts';
import { RECORD_KV_CACHE_TTL_SECONDS } from './document-record-prefetch.ts';
import {
  type Adoption,
  adoptDecoded,
  copyMaxAgeMs,
  heldLater,
  type Origin,
} from './generation-adoption.ts';
import {
  currentRecordCopy,
  READ_COPY_AFTER_ROUTING,
  type CopyStamps,
  dropCopyIf,
  dropCopyIfStill,
  keepCopyAhead,
  readCopy,
  type RecordCopy,
  worthKeeping,
} from './generation-copy.ts';
import { confirmHeldRecordBehind } from './generation-current.ts';
import type {
  GenerationKey as HoldKey,
  GenerationLoad as HoldLoad,
  HeldGeneration as HeldRecord,
  LoadOptions as HoldOptions,
  Read as HoldRead,
} from './generation-hold.ts';
import { askKv, selectedKv, type KvAnswer } from './generation-kv.ts';
import { acceptTiered, type TieredDocumentRead } from './tiered-document.ts';

/**
 * The delivery record of an entry: the current generation of a hosted application's route, as
 * the cache authority wrote it to KV. Read the way a shell is read — this data center's copy in the
 * Cache API and KV together, the first with a record answering — by a request whose isolate holds
 * nothing of the entry, and behind the response of one whose hold on it is over (`readGeneration`;
 * what an isolate holds, and how long it serves it for, is `generation-hold.ts`). What the record
 * says of its own freshness is judged by the caller; here it is bytes, decoded and verified, or a
 * reason there are none.
 *
 * KV stays the answer for regional copies. A verified authority record can bridge a cached KV
 * absence for its configured hold plus one KV window. Only another verified authority answer
 * renews that grace. A copy that answered first is weighed against KV behind the response:
 * a record KV has moved on to replaces the copy in this isolate's memory and the data center,
 * and a record KV no longer has takes the copy away. What a copy is, and what it is trusted
 * with, is `generation-copy.ts`.
 *
 * A record never gives way to an earlier one, copies kept or not. Records of an entry are ordered
 * by their `revision` — the scope's revision at the record's last change, which only goes up — and
 * requests overlap: KV can be behind in one data center, a copy can be kept before this isolate
 * read further, and one request's answer can come back after another's later one. So an answer
 * behind the record this isolate holds is neither held nor served in its place, and one behind the
 * copy the data center holds now is not kept over it. An answer that there is no record takes away
 * only what its request had seen, since it cannot be ordered against a record another request put
 * in place meanwhile.
 *
 * The copy is read beside KV by a read before the first byte, which it can take the wait for KV
 * off, and by one behind the response alike, which it cannot: that one is the same read, and keeps
 * the copy in line with KV. For an entry KV answered this isolate about within its cache life in
 * the data center (`KV_ANSWER_HELD_MS`), though, KV answers from there as fast as the copy would,
 * and reading the copy beside it would only be work beside the response; it is read then only if KV
 * fails. That life is counted from KV's first answer, not from each: the read after it is made
 * beside the copy again, which is what keeps the copy of a page this isolate serves often from
 * staying behind KV or ageing out.
 */

const MS_PER_SECOND = 1000;
/**
 * How long KV keeps a record it answered with in a data center (`cacheTtl`): for that long after KV
 * first answered this isolate about an entry, it answers the next read of it from the data center.
 */
export const KV_ANSWER_HELD_MS = RECORD_KV_CACHE_TTL_SECONDS * MS_PER_SECOND;
async function adopt(
  edge: EdgeContext,
  read: Read,
  bytes: RecordBytes,
  origin: Origin,
): Promise<Adoption> {
  const decoded =
    read.options.prefetch?.verifiedBytes(bytes) ??
    decodeGenerationPack(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  if (decoded.kind !== 'ok') {
    logWarn('delivery record unusable', {
      key: read.recordKey,
      kind: decoded.kind,
      origin: origin.kind,
    });
    return { kind: 'unusable', reason: decoded.kind };
  }
  const byteLength = bytes instanceof Uint8Array ? bytes.buffer.byteLength : bytes.byteLength;
  return adoptDecoded(edge, read, decoded, { origin, byteLength });
}

/**
 * What the edge held of the entry before any of this: the record this isolate last read, past its
 * hold or not, which a failed read offers for what it is worth.
 */
function lastHeld(edge: EdgeContext, recordKey: string): DecodedGenerationPack | undefined {
  return edge.runtime.memory.generations.get(recordKey)?.pack;
}

/** Revisions start at zero, so this is below any a request can have seen. */
const NOTHING_SEEN = -1;

/**
 * The latest revision a request had seen of the entry before KV answered it: the record its
 * isolate held when it began, and the copy it read. An answer that there is no record — or none
 * the edge can read — speaks for no more than that. A record another request put in place since
 * may be later than that answer or earlier; it is left for the next read of KV to settle.
 * `NOTHING_SEEN` for a request that had seen neither (`dropSeen`).
 */
function seenBy(read: Read, copy: CopyStamps | undefined): number {
  return Math.max(read.heldRevision ?? NOTHING_SEEN, copy?.revision ?? NOTHING_SEEN);
}

/** A confirmed record survives its configured hold plus one negative-KV window. */
function gracedAuthority(edge: EdgeContext, read: Read): HeldGeneration | undefined {
  const held = edge.runtime.memory.generations.get(read.recordKey);
  const confirmedAt = held?.authorityConfirmedAt;
  const { settings } = read;
  if (
    held === undefined ||
    confirmedAt === undefined ||
    settings === undefined ||
    settings.holdMs === 0
  )
    return undefined;
  const age = edge.runtime.now() - confirmedAt;
  if (
    age < 0 ||
    age >= settings.holdMs + KV_ANSWER_HELD_MS ||
    isInvalidated(edge.runtime.memory, held.pack, edge.app?.deploymentId)
  )
    return undefined;
  confirmHeldRecordBehind(edge, read.key, settings);
  return held;
}

/**
 * Forget the record this isolate holds of the entry, for a KV that bears none out: KV holds none —
 * an absence held, when the read asks for that — or holds one the edge cannot read. Not one later
 * than what the request had seen (`seenBy`), which is kept, absence and all.
 */
function forgetSeen(edge: EdgeContext, read: Read, seen: number, absent: boolean): void {
  const held = edge.runtime.memory.generations.get(read.recordKey);
  // Nor one another read put in place after this one began, the same revision included: under a
  // hold of zero every request reads, and one that read the record again while this was out knows
  // later than this answer does what KV holds. One this read put in place itself, from the data
  // center's copy, is this read's to take back.
  // By the pack: a renewal of the hold (`generation-hold.ts`) holds the same one again, and has
  // read nothing, where every read decodes its own.
  const putSince = held?.pack !== read.heldAtStart?.pack && held?.pack !== read.adopted.held?.pack;
  if (held !== undefined && (putSince || held.pack.header.revision > seen)) {
    return;
  }
  edge.runtime.memory.generations.delete(read.recordKey);
  if (absent && read.options.holdAbsence === true && absenceHoldable(edge, read)) {
    edge.runtime.memory.absentRecords.set(read.recordKey, edge.runtime.now());
  }
}

/**
 * Whether an absence the read found may be held: it set out once KV can no longer answer with what
 * it held before the scope's latest at-once invalidation (`absencesHeldFrom`, `condemned.ts`). One
 * that set out before the invalidation, or soon after it, may have been told there was no record
 * where the invalidation reached one.
 */
function absenceHoldable(edge: EdgeContext, read: Read): boolean {
  transferInvalidations(edge.runtime.memory, edge.app?.deploymentId, read.key.scopeId);
  const heldFrom = edge.runtime.memory.invalidations.absencesHeldFrom(read.key.scopeId);
  return heldFrom === undefined || read.startedAt >= heldFrom;
}

/** A record held to its digests: fit to serve, to hold, and to keep as a copy. */
interface Verified {
  readonly bytes: RecordBytes;
  readonly revision: number;
  /** What the bytes decode to, for what this isolate knows of it beside its revision. */
  readonly pack: DecodedGenerationPack;
}

/** What KV's answer came to: what is served, and KV's record, when it checked out. */
interface KvRead {
  readonly load: GenerationLoad;
  readonly verified: Verified | undefined;
}

/** A record this isolate holds, answering in place of an earlier one KV or the copy brought. */
function heldLoad(held: HeldGeneration, lookupMs: number, afterKv: boolean): GenerationLoad {
  const load = { kind: 'generation', pack: held.pack, source: 'memory', lookupMs } as const;
  return afterKv ? { ...load, afterKv } : load;
}

/**
 * KV's answer, served as it always has been. A record KV holds none of, or none the edge can read,
 * is forgotten by this isolate too — the one its request had seen, and nothing another request put
 * in place meanwhile (`forgetSeen`): a record held is served past its hold (`generation-hold.ts`),
 * and one KV no longer bears out would otherwise be served for good. A record behind the one this
 * isolate holds — KV behind in this data center, or another request's later answer put in place
 * first — answers with the later one instead.
 */
async function readKv(edge: EdgeContext, read: Read, answer: KvAnswer): Promise<KvRead> {
  const since = (): number => edge.runtime.now() - read.startedAt;
  switch (answer.kind) {
    case 'failed': {
      const held = lastHeld(edge, read.recordKey);
      const load = { kind: 'unavailable', detail: answer.detail, held, lookupMs: since() } as const;
      return { load, verified: undefined };
    }
    case 'none': {
      const graced = gracedAuthority(edge, read);
      if (graced !== undefined)
        return { load: heldLoad(graced, since(), true), verified: undefined };
      forgetSeen(edge, read, seenBy(read, undefined), true);
      return { load: { kind: 'none', lookupMs: since() }, verified: undefined };
    }
    case 'bytes': {
      return readKvRecord(edge, read, answer.bytes);
    }
  }
}

async function readKvRecord(edge: EdgeContext, read: Read, bytes: ArrayBuffer): Promise<KvRead> {
  const adopted = await adopt(edge, read, bytes, { kind: 'kv' });
  switch (adopted.kind) {
    case 'unusable': {
      forgetSeen(edge, read, seenBy(read, undefined), false);
      const lookupMs = edge.runtime.now() - read.startedAt;
      return { load: { kind: 'unusable', reason: adopted.reason, lookupMs }, verified: undefined };
    }
    case 'behind': {
      const load = heldLoad(adopted.held, edge.runtime.now() - read.startedAt, true);
      return { load, verified: { bytes, revision: adopted.revision, pack: adopted.pack } };
    }
    case 'adopted': {
      const load: GenerationLoad = {
        kind: 'generation',
        pack: adopted.pack,
        source: 'kv',
        readBytes: bytes.byteLength,
        lookupMs: adopted.readAt - read.startedAt,
      };
      const { pack } = adopted;
      return { load, verified: { bytes, revision: pack.header.revision, pack } };
    }
  }
}

/** A read with copies kept: KV's read under way, and how old a copy may be and still answer. */
interface BesideRead extends Read {
  readonly kv: Promise<KvAnswer>;
  readonly maxAgeMs: number;
}

/** A read of KV and of this data center's copy together, both already under way. */
interface CopiedRead extends BesideRead {
  readonly copy: Promise<RecordCopy | undefined>;
}

/**
 * Keep a record as the data center's copy, unless this isolate holds a later one or was told of an
 * invalidation that reaches it (`isInvalidated`, `condemned.ts`): a copy is never made of a record
 * the isolate already knows to be behind, or invalidated — at once, or with a window, which leaves
 * it to the Function — that other isolates would serve, for as long as the copy's life, however
 * soon KV shows what replaced it. Both are judged when the copy is kept, after the read, and again
 * after each wait of the keeping (`keepCopyAhead`): what invalidates the record may arrive while
 * any of them is out, and so may a later record, another request's read put in place.
 */
async function keepLatest(edge: EdgeContext, read: BesideRead, record: Verified): Promise<void> {
  const untouched = (): boolean =>
    !isInvalidated(edge.runtime.memory, record.pack, edge.app?.deploymentId);
  const latest = (): boolean => heldLater(edge, read.recordKey, record.revision) === undefined;
  const wanted = (): boolean => latest() && untouched();
  if (wanted()) {
    await keepCopyAhead(edge, read.recordKey, record, { maxAgeMs: read.maxAgeMs, wanted });
  }
}

/**
 * Take the copy away for a KV that bears no record out, unless the copy there now is later than
 * what the request had seen (`seenBy`): of a later revision, or of the same one kept again since
 * the request began — by another request whose read of KV confirmed it, which may be the later of
 * the two answers. A request that had seen nothing — its isolate held no record of the entry and it
 * read no copy, as a read of KV alone does once the record has left the isolate's memory — takes
 * away the copy that was there when it began, whatever its revision: the answer came after it, and a
 * copy of a record KV no longer bears out would answer the isolates that have not asked. One kept
 * since is left, as it is by a request that had seen something.
 */
async function dropSeen(edge: EdgeContext, read: BesideRead, seen: number): Promise<void> {
  const seenCopy = (now: CopyStamps): boolean => {
    return seen === NOTHING_SEEN
      ? now.keptAt <= read.startedAt
      : now.revision < seen || (now.revision === seen && now.keptAt <= read.startedAt);
  };
  await dropCopyIf(edge, read.recordKey, read.maxAgeMs, seenCopy);
}

/**
 * Hold a copy later than what KV answered — KV behind in this data center — so that this isolate
 * answers with it from now on rather than with KV's earlier record. One that cannot be held is
 * taken away.
 */
async function holdCopy(edge: EdgeContext, read: CopiedRead, copy: RecordCopy): Promise<void> {
  const adopted = await adopt(edge, read, copy.bytes, {
    kind: 'copy',
    revision: copy.revision,
    extendedOnly: edge.runtime.now() - copy.keptAt >= read.maxAgeMs,
  });
  if (adopted.kind === 'unusable') {
    await dropCopyIfStill(edge, read.recordKey, read.maxAgeMs, copy);
  }
}

/**
 * Bring this data center's copy, and the record this isolate holds, in line with what KV answered
 * to a request it served, behind the response: KV's record kept when the copy is missing or
 * behind, a copy ahead of it held in its place, and the copy taken away when KV holds no record or
 * one the edge cannot read. A KV that failed says nothing to align with. A copy the request could
 * not serve is taken away first, in the same turn, so nothing kept after it goes with it.
 */
async function settleCopy(
  edge: EdgeContext,
  read: CopiedRead,
  kv: { readonly answer: KvAnswer; readonly verified: Verified | undefined },
  unusable: RecordCopy | undefined,
): Promise<void> {
  if (unusable !== undefined) {
    await dropCopyIfStill(edge, read.recordKey, read.maxAgeMs, unusable);
  }
  if (kv.answer.kind === 'none' && gracedAuthority(edge, read) !== undefined) return;
  if (kv.answer.kind === 'failed') {
    return;
  }
  const copy = unusable === undefined ? await read.copy : undefined;
  const { verified } = kv;
  if (verified === undefined) {
    await dropSeen(edge, read, seenBy(read, copy));
    return;
  }
  if (copy !== undefined && copy.revision > verified.revision) {
    await holdCopy(edge, read, copy);
    return;
  }
  if (worthKeeping(edge, copy, verified.revision, read.maxAgeMs)) {
    await keepLatest(edge, read, verified);
  }
}

/** KV's answer served, and the data center's copy brought in line with it behind the response. */
async function answerFromKv(
  edge: EdgeContext,
  read: CopiedRead,
  answer: KvAnswer,
  unusable: RecordCopy | undefined,
): Promise<GenerationLoad> {
  const { load, verified } = await readKv(edge, read, answer);
  edge.ctx.waitUntil(settleCopy(edge, read, { answer, verified }, unusable));
  return load;
}

/** What came of the copy a request read: served, or one that could not be. */
type CopyOutcome =
  | { readonly kind: 'served'; readonly load: GenerationLoad }
  | { readonly kind: 'unusable' };

/**
 * The copy served: decoded, checked to be the entry's record at the revision it says, and held by
 * this isolate as a record read from KV would be — unless this isolate holds a later record, which
 * answers instead.
 */
async function fromCopy(
  edge: EdgeContext,
  read: CopiedRead,
  copy: RecordCopy,
): Promise<CopyOutcome> {
  const adopted = await adopt(edge, read, copy.bytes, {
    kind: 'copy',
    revision: copy.revision,
    extendedOnly: edge.runtime.now() - copy.keptAt >= read.maxAgeMs,
  });
  switch (adopted.kind) {
    case 'unusable': {
      return { kind: 'unusable' };
    }
    case 'behind': {
      const lookupMs = edge.runtime.now() - read.startedAt;
      return { kind: 'served', load: heldLoad(adopted.held, lookupMs, false) };
    }
    case 'adopted': {
      const lookupMs = adopted.readAt - read.startedAt;
      const load = {
        kind: 'generation',
        pack: adopted.pack,
        source: 'cache-api',
        lookupMs,
      } as const;
      read.options.documentSample?.copySelected(copy.keptAt, read.startedAt, read.maxAgeMs);
      return { kind: 'served', load };
    }
  }
}

/** KV's record, weighed against the copy that answered before it came back. */
async function confirmWith(
  edge: EdgeContext,
  read: CopiedRead,
  copy: RecordCopy,
  bytes: ArrayBuffer,
): Promise<void> {
  const decoded =
    read.options.prefetch?.verifiedBytes(bytes) ?? decodeGenerationPack(new Uint8Array(bytes));
  if (decoded.kind !== 'ok') {
    logWarn('delivery record unusable', { key: read.recordKey, kind: decoded.kind, origin: 'kv' });
    forgetSeen(edge, read, seenBy(read, copy), false);
    await dropSeen(edge, read, seenBy(read, copy));
    return;
  }
  const { revision } = decoded.pack.header;
  if (revision === copy.revision) {
    // Kept again from the copy's own bytes: the same record as KV's, and the ones an isolate held
    // to their digests before it kept them, where KV's were only decoded here for their revision.
    if (worthKeeping(edge, copy, revision, read.maxAgeMs)) {
      const copyBytes = copy.bytes instanceof Uint8Array ? copy.bytes : new Uint8Array(copy.bytes);
      const verified = decodeGenerationPack(copyBytes);
      if (verified.kind === 'ok') {
        await keepLatest(edge, read, { bytes: copy.bytes, revision, pack: verified.pack });
      }
    }
    return;
  }
  if (revision < copy.revision) {
    // KV behind in this data center: the copy saw further, and nothing changes.
    return;
  }
  const from = { origin: { kind: 'kv' }, byteLength: bytes.byteLength } as const;
  const adopted = await adoptDecoded(edge, read, decoded, from);
  if (adopted.kind === 'unusable') {
    forgetSeen(edge, read, seenBy(read, copy), false);
    await dropSeen(edge, read, seenBy(read, copy));
    return;
  }
  await keepLatest(edge, read, { bytes, revision, pack: decoded.pack });
}

/**
 * KV's answer to a request the copy answered, weighed behind the response. The same record leaves
 * everything as it is, the copy kept again once it is far enough into its age; a later one replaces
 * the copy in this isolate's memory and in the data center, unless a later one still was held or
 * kept meanwhile; an earlier one is KV behind here, and changes nothing; none, or one the edge
 * cannot read, takes the copy away in both — the copy the request served, and nothing later put in
 * place meanwhile. A KV that failed leaves the copy answering, which is what it is for while KV
 * cannot be read.
 */
async function confirmCopy(edge: EdgeContext, read: CopiedRead, copy: RecordCopy): Promise<void> {
  const answer = await read.kv;
  switch (answer.kind) {
    case 'failed': {
      return;
    }
    case 'none': {
      if (gracedAuthority(edge, read) !== undefined) return;
      forgetSeen(edge, read, seenBy(read, copy), true);
      await dropSeen(edge, read, seenBy(read, copy));
      return;
    }
    case 'bytes': {
      await confirmWith(edge, read, copy, answer.bytes);
    }
  }
}

async function kvFirst(kv: Promise<KvAnswer>): Promise<{ readonly kv: KvAnswer }> {
  return { kv: await kv };
}

async function copyFirst(
  copy: Promise<RecordCopy | undefined>,
): Promise<{ readonly copy: RecordCopy | undefined }> {
  return { copy: await copy };
}

/** A tier candidate never delays KV. It is scoped to the selected request and cannot grant an isolate hold. */
async function afterLocalMiss(
  edge: EdgeContext,
  read: CopiedRead,
  tiered: TieredDocumentRead,
  unusable: RecordCopy | undefined,
): Promise<GenerationLoad> {
  try {
    const first = await Promise.race([
      kvFirst(read.kv),
      tiered.candidate(edge).then((candidate) => ({ candidate })),
    ]);
    if ('candidate' in first && first.candidate !== undefined) {
      const candidate = first.candidate;
      const load = await acceptTiered(edge, read, candidate);
      if (load !== undefined) {
        const { revision } = candidate.decoded.pack.header;
        // KV in this data center can still name an older revision. Reconcile a verified
        // same/newer answer normally; never seed memory or the local cache from older bytes.
        edge.ctx.waitUntil(
          (async () => {
            const answer = await read.kv;
            if (answer.kind === 'failed') return;
            const decoded =
              answer.kind === 'bytes'
                ? decodeGenerationPack(new Uint8Array(answer.bytes))
                : undefined;
            if (decoded?.kind === 'ok' && decoded.pack.header.revision >= revision) {
              await answerFromKv(edge, read, answer, unusable);
            } else {
              // No positive KV window for a region known to be behind the published record.
              edge.runtime.memory.kvAnswered.delete(read.recordKey);
              if (unusable !== undefined)
                await dropCopyIfStill(edge, read.recordKey, read.maxAgeMs, unusable);
            }
          })(),
        );
        return load;
      }
    }
    return answerFromKv(edge, read, 'kv' in first ? first.kv : await read.kv, unusable);
  } finally {
    tiered.cancel();
  }
}

/**
 * The record from whichever of the two has it first.
 *
 * A copy in hand answers at once, and KV's answer is weighed against it behind the response. No
 * copy — none, too old, or one that cannot be served — leaves KV to answer as it always has. KV
 * answering first is served as it always has been too, unless this isolate holds a later record,
 * and a copy that turns out to be later than KV's is held for the requests after this one. A KV
 * that failed waits for the copy, which is then the only record there is.
 */
async function loadBeside(edge: EdgeContext, read: CopiedRead): Promise<GenerationLoad> {
  const first = await Promise.race([kvFirst(read.kv), copyFirst(read.copy)]);
  if ('copy' in first) {
    const { copy } = first;
    const outcome = copy === undefined ? undefined : await fromCopy(edge, read, copy);
    if (copy !== undefined && outcome?.kind === 'served') {
      edge.ctx.waitUntil(confirmCopy(edge, read, copy));
      return outcome.load;
    }
    const unusable = outcome?.kind === 'unusable' ? copy : undefined;
    if (read.options.tiered !== undefined)
      return afterLocalMiss(edge, read, read.options.tiered, unusable);
    return answerFromKv(edge, read, await read.kv, unusable);
  }
  if (first.kv.kind === 'failed') {
    const copy = await read.copy;
    const outcome = copy === undefined ? undefined : await fromCopy(edge, read, copy);
    if (outcome?.kind === 'served') {
      return outcome.load;
    }
    return answerFromKv(edge, read, first.kv, outcome?.kind === 'unusable' ? copy : undefined);
  }
  return answerFromKv(edge, read, first.kv, undefined);
}

/**
 * KV's answer, noted when it is one and none is noted yet: for KV's cache life from here, it
 * answers this isolate about the entry from the data center (`KV_ANSWER_HELD_MS`). The answers
 * within that life do not extend it, so the read after it is made beside the copy again — once,
 * however often the page is asked for here — and weighed against KV as every such read is, which
 * keeps the copy of a page this isolate serves often in line with KV and within its age for the
 * isolates that have not asked.
 */
async function noted(
  edge: EdgeContext,
  recordKey: string,
  kv: Promise<KvAnswer>,
): Promise<KvAnswer> {
  const answer = await kv;
  const { kvAnswered } = edge.runtime.memory;
  if (answer.kind !== 'failed' && kvAnswered.get(recordKey) === undefined) {
    kvAnswered.set(recordKey, true);
  }
  return answer;
}

/**
 * KV alone, for an entry KV answered this isolate about within its cache life in the data center:
 * KV answers from there as fast as the copy would. A KV that holds no record, or none the edge can
 * read, takes away a copy of one this isolate had seen — or, holding none, the copy there when the
 * read began — as beside the copy; a record later than the one this isolate held is kept as the
 * copy behind the response, as beside it, so that an isolate that has not asked is not answered
 * with the earlier one until the next read beside the copy. A KV that fails is read beside the
 * copy after all, which is then the only record there is.
 */
async function loadAfterKv(edge: EdgeContext, read: BesideRead): Promise<GenerationLoad> {
  const answer = await read.kv;
  if (answer.kind === 'failed') {
    return loadBeside(edge, { ...read, copy: copyBeside(edge, read) });
  }
  const { load, verified } = await readKv(edge, read, answer);
  if (verified === undefined) {
    if (answer.kind !== 'none' || gracedAuthority(edge, read) === undefined)
      edge.ctx.waitUntil(dropSeen(edge, read, seenBy(read, undefined)));
  } else if (verified.revision > (read.heldRevision ?? NOTHING_SEEN)) {
    edge.ctx.waitUntil(keepLatest(edge, read, verified));
  }
  return load;
}

async function selectedLocalCopy(
  edge: EdgeContext,
  read: BesideRead,
): Promise<RecordCopy | undefined> {
  const staged = await (read.options.localCopy ?? readCopy(edge, read.recordKey, read.maxAgeMs));
  const copy =
    staged === READ_COPY_AFTER_ROUTING
      ? await readCopy(edge, read.recordKey, read.maxAgeMs)
      : staged;
  if (
    copy === undefined ||
    copy.revision < (read.options.prefetch?.target.revision ?? NOTHING_SEEN)
  )
    return;
  return currentRecordCopy(edge, copy, read.maxAgeMs);
}

function copyBeside(edge: EdgeContext, read: BesideRead): Promise<RecordCopy | undefined> {
  return read.options.prefetch === undefined
    ? readCopy(edge, read.recordKey, read.maxAgeMs)
    : selectedLocalCopy(edge, read);
}

/**
 * Read the entry's record: before the first byte for a request whose isolate holds nothing of it,
 * and behind the response for one that found its hold over (`generation-hold.ts`), whose record —
 * served, and held again — is the one the read is weighed against (`heldRevision`).
 */
export function readGeneration(
  edge: EdgeContext,
  key: GenerationKey,
  settings: RuntimeCacheSettings,
  options: LoadOptions = {},
): Promise<GenerationLoad> {
  return inEdgeSpan(edge.runtime, 'edge.cache_record', () =>
    readStoredGeneration(edge, key, settings, options),
  );
}

async function readStoredGeneration(
  edge: EdgeContext,
  key: GenerationKey,
  settings: RuntimeCacheSettings,
  options: LoadOptions,
): Promise<GenerationLoad> {
  const startedAt = edge.runtime.now();
  const recordKey = kvGenerationKey(key.scopeId, key.entryId);
  const kv =
    options.prefetch === undefined
      ? askKv(edge, recordKey, options.documentSample)
      : selectedKv(edge, recordKey, options.prefetch, options.documentSample);
  const maxAgeMs = copyMaxAgeMs(edge, settings);
  const heldAtStart = edge.runtime.memory.generations.get(recordKey);
  const heldRevision = heldAtStart?.pack.header.revision;
  const asked = {
    key,
    recordKey,
    options,
    settings,
    startedAt,
    heldRevision,
    heldAtStart,
    adopted: { held: undefined },
  };
  if (maxAgeMs === 0) {
    const read: Read = { ...asked, copies: false };
    return (await readKv(edge, read, await kv)).load;
  }
  const answeredLately = edge.runtime.memory.kvAnswered.get(recordKey) !== undefined;
  const read = { ...asked, copies: true, maxAgeMs };
  const beside = { ...read, kv: noted(edge, recordKey, kv) };
  if (answeredLately) {
    return loadAfterKv(edge, beside);
  }
  // Both at once, as a shell's are read: waiting on the Cache API before asking KV would be
  // first-byte in every data center that holds no copy, and waiting on KV with a copy in hand is
  // the wait the copy is there to take away.
  return loadBeside(edge, { ...beside, copy: copyBeside(edge, beside) });
}

export type GenerationKey = HoldKey;
export type GenerationLoad = HoldLoad;
export type HeldGeneration = HeldRecord;
export type LoadOptions = HoldOptions;
export type Read = HoldRead;

export { adoptDecoded, copyMaxAgeMs, heldLater } from './generation-adoption.ts';
