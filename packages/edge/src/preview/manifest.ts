import {
  fromStoredManifest,
  type ManifestViews,
  parseProjectManifest,
  type ProjectManifest,
  READ_MANIFEST_SCHEMA_VERSIONS,
} from '@stayingupwind/core/manifest';
import { classifyStaticFile } from '@stayingupwind/core/request';
import { decodeUtf8 } from '@stayingupwind/core/util';
import {
  builtinDeliveryPolicy,
  DEFAULT_DELIVERY_POLICY,
  type DeliveryPolicy,
  deliveryPolicySchema,
  type EdgePointer,
} from '@stayingupwind/host/delivery';
import { KV_DEFAULT_POLICY_KEY, kvPolicyKey } from '@stayingupwind/host/storage';

import type { EdgeBindings } from '../bindings.ts';
import type { RecordBytes } from '../cache/cache-body.ts';
import type { EdgeRuntime } from '../edge-runtime.ts';
import type { PolicyStandIn } from '../memory/caches.ts';
import { logWarn } from '../observability/logger.ts';
import { inEdgeSpan } from '../observability/spans.ts';
import { checkManifestContentTypes } from './manifest-content-types.ts';
import {
  type LocalRead,
  type ManifestCopy,
  readCopies,
  rememberCopy,
  SHA256_HEX,
} from './manifest-copies.ts';
import { selectedPolicy } from './selected-policy.ts';
import { boundedLookup, type HoldRefresh, type Lookup, MISSING } from './storage.ts';

export type { ManifestCopy } from './manifest-copies.ts';

const POLICY_KV_CACHE_TTL_SECONDS = 60;
/** Each cold policy KV read has its own budget; a stand-in can require three sequential reads. */
const POLICY_READ_BUDGET_MS = 2000;
const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
/**
 * How long the pointer naming a manifest must have stood before a live read of it asks KV for the
 * day. KV caches a miss for as long as it was asked to keep the answer, and a manifest is written
 * only moments before validation proves it and the pointer goes out, so a colo whose copy of KV had
 * not caught up when the pointer's first requests arrived would answer every cold isolate there a
 * miss for a day, each then asking the durable copy. KV makes a write visible everywhere within
 * about a minute; five leave room for its tail. Until then a live read asks for the short TTL, and
 * a miss it meets is gone again in half a minute.
 */
const MANIFEST_SETTLE_MINUTES = 5;
const MANIFEST_SETTLE_MS = MANIFEST_SETTLE_MINUTES * MINUTE_MS;
/**
 * How long a manifest that did not parse is taken for absent. Its id names its content, so bytes
 * that do not parse under it never will — and asking both stores again once a pointer's life, as
 * an absence is asked, would only read and refuse the same bytes every ten seconds. A deployment
 * that fixes it publishes another id. An hour, as a suspect manifest is held: long enough that the
 * bytes are not read again and again, and not so long that one reading is held for good.
 */
const INVALID_MANIFEST_HOLD_MS = MINUTES_PER_HOUR * MINUTE_MS;
export interface ManifestOptions {
  /**
   * Whether an absence may be held for the hold, as a presence is.
   *
   * Live traffic holds it: a project whose manifest is not there asks both stores again for every
   * request otherwise. Validation does not, and must not — its manifest is written a moment before
   * the run asks for it, and a colo that saw the absence first would answer `missing` for the
   * whole hold and fail a deployment that is only propagating. The saving is a live path's; the
   * run makes a handful of requests. Nor does the read ahead of a refreshed pointer
   * (`pointer.ts`): the absence it found would be held against the requests after it.
   */
  readonly holdAbsence?: boolean | undefined;
  /**
   * Whether this is live traffic's read rather than validation's, which is what KV's day-long TTL
   * and the hedge with the durable copy are for (`readCopies`). Absent, as `holdAbsence`: the read
   * ahead of a refreshed pointer is the one live read that holds no absence.
   */
  readonly live?: boolean | undefined;
  /**
   * When the pointer that names the manifest was written (`updatedAt`). A live read asks KV to keep
   * the answer a day only once that is `MANIFEST_SETTLE_MS` ago; without it, it asks for the short
   * TTL.
   */
  readonly namedSince?: string | undefined;
  /**
   * Where the read of the store that lost the race is kept running once the answer no longer waits
   * on it. Live traffic passes `ctx.waitUntil`: a request that ends first would cancel it, and KV's
   * read is what fills the data center's KV cache, which the next isolate to miss asks first.
   */
  readonly keep?: HoldRefresh | undefined;
  readonly manifestCopy?: ManifestCopy | undefined;
  /** Only a live pointer can name a representation of its canonical manifest. */
  readonly view?: ManifestViewRead | undefined;
  /** The requested URL when only a confirmed shipped file can use a resident view. */
  readonly fileRequest?: URL | undefined;
}

/**
 * A manifest just parsed, held for the requests after it. One past everything an isolate holds
 * (`manifestCharge`) is not: parsed anew for every request, it would cost each the parse and the
 * heap the budget refused, so it is held as absent, as one that does not parse is, and the bytes
 * are read again once the hold is up. A deploy refuses such a manifest before it is written
 * (`oversizedManifest`, `@stayingupwind/deploy/manifest`); one written all the same is missing to
 * validation too, which holds no absence, rather than proved as it is: live traffic would pass
 * every request of it through without it, its `_next/` files among them, which its Workers do not
 * carry.
 */
function heldOrAnswered(
  runtime: EdgeRuntime,
  parsed: {
    readonly manifestId: string;
    readonly manifest: ProjectManifest;
    readonly bytes: number;
  },
  holdAbsence: boolean,
): Lookup<ProjectManifest> {
  const { manifestId, manifest, bytes } = parsed;
  if (runtime.memory.manifests.set(manifestId, manifest, bytes)) {
    return { kind: 'found', value: manifest };
  }
  logWarn('manifest too large to hold', { manifestId, bytes });
  if (holdAbsence) {
    runtime.memory.absentManifests.set(manifestId, true);
  }
  return MISSING;
}

/** The one default the schema fills in that a manifest from before its field may not carry. */
interface StoredImages {
  dangerouslyAllowLocalIP?: boolean;
}

/**
 * The versions a manifest is read at: this edge's own, and each one a manifest still serving may
 * have been published at (`READ_MANIFEST_SCHEMA_VERSIONS`). The schema reads the same ones.
 */
const READ_VERSIONS: ReadonlySet<unknown> = new Set<unknown>(READ_MANIFEST_SCHEMA_VERSIONS);

/**
 * A manifest its digest vouches for, read without the schema.
 *
 * Validating a large one costs the isolate that reads it first 8–10 ms of CPU (some 180 KiB of
 * JSON): a Worker may not generate code, so the schema is walked field by field, and it is walked
 * on the path of a first byte. The digest is proof enough that these are the bytes the schema
 * already passed where they were written; and a writer of a version wrote nothing its readers
 * refuse (`MANIFEST_SCHEMA_VERSION`), so what is left to check is the version — one the schema
 * reads (`READ_VERSIONS`), or every manifest published before a bump would be missing to an edge
 * that has it. The schema transforms nothing and fills one default, which is filled here the same
 * way; what a stored manifest names by its place in its tables is put back first, as the schema's
 * reading puts it back (`fromStoredManifest`).
 */
function vouchedManifest(text: string): ProjectManifest {
  const parsed: unknown = fromStoredManifest(JSON.parse(text));
  const version =
    typeof parsed === 'object' && parsed !== null && 'schemaVersion' in parsed
      ? parsed.schemaVersion
      : undefined;
  if (!READ_VERSIONS.has(version)) {
    throw new Error(
      `not a manifest of a schema version this edge reads (${[...READ_VERSIONS].join(', ')})`,
    );
  }
  const images = (parsed as { readonly images?: StoredImages }).images;
  if (images !== undefined) {
    images.dangerouslyAllowLocalIP ??= false;
  }
  return parsed as ProjectManifest;
}

function decodedManifest(manifestId: string, bytes: RecordBytes): ProjectManifest {
  // Charge the bytes the deploy's limit counts, independently of the length of the decoded text.
  const text = decodeUtf8(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  const manifest = SHA256_HEX.test(manifestId) ? vouchedManifest(text) : parseProjectManifest(text);
  checkManifestContentTypes(manifest);
  return manifest;
}

/**
 * Parse stored bytes and hold the manifest; `missing` when they do not parse, which is held as an
 * absence for as long as a manifest that never becomes valid is worth holding (`INVALID_…`).
 *
 * Whichever store answered, bytes under a digest have been checked against it by now
 * (`takenUnder`). Those under an id that is no digest — no manifest a deploy writes — are read
 * through the whole schema, as they always were.
 */
function parseStored(
  runtime: EdgeRuntime,
  manifestId: string,
  bytes: RecordBytes,
  admission: { readonly holdAbsence: boolean; readonly local?: ManifestCopy },
): Lookup<ProjectManifest> {
  const { holdAbsence, local } = admission;
  try {
    const previous = local === undefined ? undefined : runtime.memory.manifests.get(manifestId);
    const manifest = previous ?? decodedManifest(manifestId, bytes);
    if (local?.accept?.(manifest) === false) return MISSING;
    if (previous !== undefined) return { kind: 'found', value: previous };
    return heldOrAnswered(runtime, { manifestId, manifest, bytes: bytes.byteLength }, holdAbsence);
  } catch (error) {
    // A data fact like a missing key (nothing to retry), not a storage failure — so it is held as
    // one, and the bytes are not read and parsed again for every request meanwhile.
    logWarn('invalid manifest', {
      manifestId,
      detail: error instanceof Error ? error.message : String(error),
    });
    if (holdAbsence) {
      runtime.memory.absentManifests.set(manifestId, true, INVALID_MANIFEST_HOLD_MS);
    }
    return MISSING;
  }
}

/** The manifest this isolate holds, as a lookup's answer. */
function held(runtime: EdgeRuntime, manifestId: string): Lookup<ProjectManifest> | undefined {
  const value = runtime.memory.manifests.get(manifestId);
  return value === undefined ? undefined : { kind: 'found', value };
}

/**
 * Held only where both stores said there is none. A store that threw said nothing — it is an
 * infrastructure fact, asked again at once (`storage.ts`) — and the answer cannot tell the two
 * apart, because R2's failure leaves KV's answer standing rather than replacing it. Held on that,
 * a colo whose R2 blinked would keep the project's `_next/` files unreachable for the whole hold.
 * The hold is the pointer's, so a manifest still propagating behind its pointer is found as soon
 * as the pointer this isolate holds is refreshed.
 */
function holdIfAbsent(
  runtime: EdgeRuntime,
  manifestId: string,
  answers: { readonly kv: Lookup<unknown>; readonly r2: Lookup<unknown> | undefined },
): void {
  if (answers.kv.kind === 'missing' && answers.r2?.kind === 'missing') {
    runtime.memory.absentManifests.set(manifestId, true);
  }
}

function liveManifestCopy(manifestId: string, options: ManifestOptions): ManifestCopy | undefined {
  if (options.manifestCopy === undefined || options.live === false || options.holdAbsence === false)
    return;
  return SHA256_HEX.test(manifestId) ? options.manifestCopy : undefined;
}

function localRead(
  runtime: EdgeRuntime,
  manifestId: string,
  copy: ManifestCopy | undefined,
): LocalRead | undefined {
  if (copy === undefined || (copy.read === undefined && copy.prefetched === undefined)) return;
  return {
    copy,
    manifestId,
    won: false,
    admit: (bytes) => parseStored(runtime, manifestId, bytes, { holdAbsence: false, local: copy }),
  };
}

/** A plain resource request may use a resident manifest if its file table admits the URL. */
export type RequestManifestView = Exclude<keyof ManifestViews, 'documentEncoding'> | 'static';

/** A pointer's request-specific representation and the identity it must belong to. */
export interface ManifestViewRead {
  readonly views: ManifestViews;
  readonly kind: RequestManifestView;
  readonly accepts: (manifest: ProjectManifest) => boolean;
}

function heldView(
  runtime: EdgeRuntime,
  id: string | undefined,
  accepts: ManifestViewRead['accepts'],
): Lookup<ProjectManifest> | undefined {
  if (id === undefined) return;
  const value = runtime.memory.manifests.get(id);
  return value !== undefined && accepts(value) ? { kind: 'found', value } : undefined;
}

function heldCompatible(
  runtime: EdgeRuntime,
  canonical: string,
  { kind, views, accepts }: ManifestViewRead,
  fileRequest: URL | undefined,
): Lookup<ProjectManifest> | undefined {
  const full = heldView(runtime, canonical, accepts);
  if (full !== undefined || (kind !== 'static' && kind !== 'flight')) return full;
  const wider =
    heldView(runtime, views.document, accepts) ?? heldView(runtime, views.segment, accepts);
  if (kind === 'flight') return wider;
  const candidate = wider ?? heldView(runtime, views.flight, accepts);
  if (fileRequest === undefined || candidate?.kind !== 'found') return;
  const manifest = candidate.value;
  const file = classifyStaticFile({
    method: 'GET',
    url: fileRequest,
    manifest,
    deployment: manifest.deployment,
  });
  return file?.kind === 'static-file' ? candidate : undefined;
}

interface ManifestStores {
  readonly env: EdgeBindings;
  readonly runtime: EdgeRuntime;
}

/** Each lookup owns its storage operations. Only verified, parsed results cross requests. */
async function lookupView(
  stores: ManifestStores,
  canonical: string,
  options: ManifestOptions,
  view: ManifestViewRead,
): Promise<Lookup<ProjectManifest>> {
  const compatible = heldCompatible(stores.runtime, canonical, view, options.fileRequest);
  if (compatible !== undefined) return compatible;
  const { kind, views, accepts } = view;
  // A static request missing every compatible representation keeps the canonical cold path.
  if (kind === 'static') return lookupManifest(stores, canonical, options);
  // A whole Flight response needs neither the segment index nor HTML encodings/preloads.
  // Its own view can be absent when publishing it would save too few bytes.
  const selected =
    views[kind] ?? (kind === 'flight' ? (views.document ?? views.segment) : undefined);
  if (selected === undefined || selected === canonical)
    return lookupManifest(stores, canonical, options);
  // Hostname copies can supply and retain only the document bytes admitted for this request.
  const durable =
    options.manifestCopy === undefined ? options : { ...options, manifestCopy: undefined };
  const result = await lookupManifest(
    stores,
    selected,
    kind === 'document' ? options : durable,
    kind === 'document' ? views.documentEncoding : undefined,
  );
  return result.kind === 'found' && accepts(result.value)
    ? result
    : lookupManifest(stores, canonical, durable);
}

export function getManifest(
  env: EdgeBindings,
  runtime: EdgeRuntime,
  manifestId: string,
  options: ManifestOptions = {},
): Promise<Lookup<ProjectManifest>> {
  const { view } = options;
  return inEdgeSpan(runtime, 'edge.manifest', () => {
    const stores = { env, runtime };
    return view === undefined
      ? lookupManifest(stores, manifestId, options)
      : lookupView(stores, manifestId, options, view);
  });
}

async function lookupManifest(
  { env, runtime }: ManifestStores,
  manifestId: string,
  options: ManifestOptions,
  documentEncoding?: 'br',
): Promise<Lookup<ProjectManifest>> {
  const holdAbsence = options.holdAbsence ?? true;
  const cached = held(runtime, manifestId);
  if (cached !== undefined) {
    return cached;
  }
  // A manifest neither store has is one this isolate was told about a moment ago; without this it
  // would ask both again for every request, and a deployment whose manifest never arrived costs
  // two round trips a request for as long as its pointer stands.
  if (holdAbsence && runtime.memory.absentManifests.get(manifestId) !== undefined) {
    return MISSING;
  }
  const settled =
    options.namedSince !== undefined &&
    // eslint-disable-next-line unicorn/prefer-temporal -- Temporal is not available in the Workers runtime.
    runtime.now() - Date.parse(options.namedSince) >= MANIFEST_SETTLE_MS;
  const copy = liveManifestCopy(manifestId, options);
  const copies = await readCopies(env, runtime, manifestId, {
    live: options.live ?? holdAbsence,
    settled,
    documentEncoding,
    keep: options.keep,
    local: localRead(runtime, manifestId, copy),
  });
  if ('local' in copies) return { kind: 'found', value: copies.local };
  // Every request that missed together waited on its own reads; the first back parses, and the
  // rest find what it parsed rather than parsing it again.
  const meanwhile = held(runtime, manifestId);
  if (meanwhile !== undefined) {
    return meanwhile;
  }
  const raw = copies.durable?.kind === 'found' ? copies.durable : (copies.kv ?? MISSING);
  if (raw.kind !== 'found') {
    if (holdAbsence) {
      holdIfAbsent(runtime, manifestId, { kv: raw, r2: copies.durable });
    }
    return raw;
  }
  const admitted = parseStored(runtime, manifestId, raw.value, { holdAbsence });
  if (admitted.kind === 'found' && copy?.verified !== undefined) {
    const writing = rememberCopy(copy, manifestId, raw.value, admitted.value);
    options.keep?.(writing);
  }
  return admitted;
}

async function readPolicy(env: EdgeBindings, policyId: string): Promise<Lookup<DeliveryPolicy>> {
  const raw = await boundedLookup(
    'policy',
    { policyId },
    async (active) => {
      const stored: unknown = await env.EDGE_STATE.get(kvPolicyKey(policyId), {
        type: 'json',
        cacheTtl: POLICY_KV_CACHE_TTL_SECONDS,
      });
      return active() ? (stored ?? undefined) : undefined;
    },
    POLICY_READ_BUDGET_MS,
  );
  if (raw.kind !== 'found') {
    return raw;
  }
  const parsed = deliveryPolicySchema.safeParse(raw.value);
  if (!parsed.success) {
    logWarn('invalid delivery policy', { policyId });
    return MISSING;
  }
  // A document is kept under the id it names (`kvPolicyKey`): one under another's key is a store's
  // fault, and taken for none, rather than served as the policy asked for under its own name.
  if (parsed.data.id !== policyId) {
    logWarn('delivery policy names another id', { policyId, named: parsed.data.id });
    return MISSING;
  }
  return { kind: 'found', value: parsed.data };
}

async function readDefaultPolicyId(env: EdgeBindings): Promise<Lookup<string>> {
  return boundedLookup(
    'default policy id',
    {},
    async (active) => {
      const raw: unknown = await env.EDGE_STATE.get(KV_DEFAULT_POLICY_KEY, {
        type: 'json',
        cacheTtl: POLICY_KV_CACHE_TTL_SECONDS,
      });
      if (!active()) return;
      const policyId =
        raw === null || typeof raw !== 'object'
          ? undefined
          : (raw as { policyId?: unknown }).policyId;
      return typeof policyId === 'string' && policyId !== '' ? policyId : undefined;
    },
    POLICY_READ_BUDGET_MS,
  );
}

/** Whether the policy served is the one that was asked for, or a stand-in. */
type PolicySource = 'exact' | PolicyStandIn['source'];

/**
 * A policy is never `missing`: an unknown id resolves to a stand-in (`source` says which). A KV
 * failure is `unavailable`, so the caller decides whether a stand-in is acceptable for its request.
 */
export type PolicyLookup =
  | { readonly kind: 'found'; readonly policy: DeliveryPolicy; readonly source: PolicySource }
  | { readonly kind: 'unavailable' };

type StandInLookup =
  | (PolicyStandIn & { readonly kind: 'found' })
  | { readonly kind: 'unavailable' };

/** What stands in for an id with no document: the built-in it names, or the default. */
async function standInFor(env: EdgeBindings, policyId: string): Promise<StandInLookup> {
  // A built-in id — the default policy, or one retired — names that policy itself, document or
  // none: not a stand-in for it, and not whatever default the operator names for the others.
  const builtin = builtinDeliveryPolicy(policyId);
  if (builtin !== undefined) {
    return { kind: 'found', policy: builtin, source: 'builtin' };
  }
  const defaultId = await readDefaultPolicyId(env);
  if (defaultId.kind === 'unavailable') {
    return defaultId;
  }
  const fallback = defaultId.kind === 'found' ? await readPolicy(env, defaultId.value) : MISSING;
  if (fallback.kind === 'unavailable') {
    return fallback;
  }
  logWarn('delivery policy missing, using a stand-in', {
    policyId,
    defaultId: defaultId.kind === 'found' ? defaultId.value : undefined,
  });
  return fallback.kind === 'found'
    ? { kind: 'found', policy: fallback.value, source: 'default-pointer' }
    : { kind: 'found', policy: DEFAULT_DELIVERY_POLICY, source: 'builtin' };
}

/**
 * Read the policy an id names, and what stands in for it when there is no document.
 *
 * `holdStandIn`: live traffic's. A stand-in it resolved is held under the id for a few seconds,
 * apart from the policies (`EdgeMemory.policyStandIns`), so that every request of a project whose
 * policy is missing does not pay up to three KV reads in a row again — the id's, the default
 * pointer's, the default's. Validation holds none and reads none held: its candidate policy was
 * written a moment before the run asks for it, and must be found the moment it is there.
 */
async function resolvePolicyFromKv(
  env: EdgeBindings,
  runtime: EdgeRuntime,
  policyId: string,
  holdStandIn: boolean,
): Promise<PolicyLookup> {
  const direct = await readPolicy(env, policyId);
  if (direct.kind === 'unavailable') {
    return direct;
  }
  if (direct.kind === 'found') {
    runtime.memory.policies.set(policyId, direct.value);
    runtime.memory.policyStandIns.delete(policyId);
    return { kind: 'found', policy: direct.value, source: 'exact' };
  }
  const standIn = await standInFor(env, policyId);
  if (holdStandIn && standIn.kind === 'found') {
    runtime.memory.policyStandIns.set(policyId, { policy: standIn.policy, source: standIn.source });
  }
  return standIn;
}

async function refreshExactPolicy(
  env: EdgeBindings,
  runtime: EdgeRuntime,
  policyId: string,
): Promise<void> {
  const direct = await readPolicy(env, policyId);
  if (direct.kind === 'found') {
    runtime.memory.policies.set(policyId, direct.value);
    return;
  }
  if (direct.kind === 'missing') {
    runtime.memory.policies.delete(policyId);
  }
}

async function refreshStandIn(
  env: EdgeBindings,
  runtime: EdgeRuntime,
  policyId: string,
): Promise<void> {
  await resolvePolicyFromKv(env, runtime, policyId, true);
}

/**
 * The stand-in live traffic resolved for an id within the last few seconds, if any. One past its
 * hold is served again while it is resolved anew behind the response, as an expired policy is: it
 * is held again first, so one resolution goes out per hold, not one per request while it is out.
 */
function heldStandIn(
  env: EdgeBindings,
  runtime: EdgeRuntime,
  policyId: string,
  holdRefresh: HoldRefresh,
): PolicyLookup | undefined {
  const standIn = runtime.memory.policyStandIns.peek(policyId);
  if (standIn === undefined) {
    return undefined;
  }
  if (standIn.stale) {
    runtime.memory.policyStandIns.set(policyId, standIn.value);
    holdRefresh(refreshStandIn(env, runtime, policyId));
  }
  return { kind: 'found', policy: standIn.value.policy, source: standIn.value.source };
}

/**
 * Policy lookup: memory → KV `policy:<id>` → the built-in the id names → KV default pointer →
 * the built-in default.
 *
 * Only an exact hit is memoised as the policy. A stand-in is a symptom of KV propagation lag, and
 * caching it under the requested id would keep serving the wrong policy for the whole TTL after KV
 * caught up; a failed read is not cached either, so the next request retries KV. What live traffic
 * does hold is the stand-in itself, for a few seconds and under a cache of its own
 * (`resolvePolicyFromKv`), and an exact read replaces it the moment KV has the document.
 *
 * An expired isolate entry is still that policy. When `holdRefresh` is provided — live traffic —
 * it is served immediately and KV runs in the background, so a hot shell is not first-byte behind
 * a 60 s TTL.
 */
export function getPolicy(
  env: EdgeBindings,
  runtime: EdgeRuntime,
  policyId: string,
  holdRefresh?: HoldRefresh,
): Promise<PolicyLookup> {
  return inEdgeSpan(runtime, 'edge.policy', () =>
    lookupPolicy(env, runtime, policyId, holdRefresh),
  );
}

async function lookupPolicy(
  env: EdgeBindings,
  runtime: EdgeRuntime,
  policyId: string,
  holdRefresh?: HoldRefresh,
): Promise<PolicyLookup> {
  const cached = runtime.memory.policies.peek(policyId);
  if (cached === undefined) {
    const standIn =
      holdRefresh === undefined ? undefined : heldStandIn(env, runtime, policyId, holdRefresh);
    return standIn ?? resolvePolicyFromKv(env, runtime, policyId, holdRefresh !== undefined);
  }
  if (!cached.stale) {
    return { kind: 'found', policy: cached.value, source: 'exact' };
  }
  if (holdRefresh !== undefined) {
    // Held again first, as a pointer is: one refresh per TTL, not one per request while it is out.
    runtime.memory.policies.set(policyId, cached.value);
    holdRefresh(refreshExactPolicy(env, runtime, policyId));
    return { kind: 'found', policy: cached.value, source: 'exact' };
  }
  return resolvePolicyFromKv(env, runtime, policyId, false);
}

/**
 * Live traffic's selected policy: a publisher's exact snapshot, or the existing lookup. Policy
 * specs never change under an id; only the pointer's selection moves. A snapshot belongs to this
 * pointer alone, so an unrelated pointer or validation still resolves its own policy from KV.
 */
export function getPolicyForPointer(
  env: EdgeBindings,
  runtime: EdgeRuntime,
  pointer: EdgePointer,
  holdRefresh?: HoldRefresh,
): Promise<PolicyLookup> {
  return inEdgeSpan(runtime, 'edge.policy', () => {
    const policy = selectedPolicy(pointer);
    return policy === undefined
      ? lookupPolicy(env, runtime, pointer.policyId, holdRefresh)
      : Promise.resolve({ kind: 'found', policy, source: 'exact' });
  });
}
