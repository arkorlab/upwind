import {
  kvArtifactKey,
  r2ArtifactKey,
  sha256Hex,
  sha256HexOfText,
} from '@stayingupwind/core/artifact';
import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import {
  type AppRuntime,
  parseProjectManifest,
  type ProjectManifest,
} from '@stayingupwind/core/manifest';
import { encodeUtf8 } from '@stayingupwind/core/util';
import type {
  CacheEnvironment,
  SeedEntriesInput,
  SeedEntriesResult,
  SeedScopeInput,
  SeedScopeResult,
} from '@stayingupwind/host/cache';
import type {
  CspNonceMode,
  DeliveryPolicy,
  EdgePointer,
  ShellBackendId,
} from '@stayingupwind/host/delivery';
import { scanPreloadLinks } from '@stayingupwind/host/preloads';
import { blobObjectKey, kvManifestKey, r2ManifestKey } from '@stayingupwind/host/storage';

import { cacheEntriesOf, seededGenerationAt, seedEntriesOf, seedScopeOf } from './cache-seed.ts';
import {
  reservedPolicyRefusal,
  type ShellPlacement,
  shellPlacementsOf,
  unimplementedBackend,
  unplaceable,
} from './delivery.ts';
import { eachBlob } from './each-blob.ts';
import { deploymentFingerprintOf } from './fingerprint.ts';
import {
  publishDocumentViews,
  type PublishedManifestViews,
  storedManifests,
} from './manifest-views.ts';
import {
  assembleManifest,
  oversizedManifest,
  routedPages,
  unreachableFunctions,
  unsupportedNext,
} from './manifest.ts';
import { edgePointerOf } from './pointer.ts';
import { DeployRefusalError, refusingCostlyPatterns } from './refusal.ts';
import { DOCUMENT_KIND, type ShellToEncode, shellsOf } from './shells.ts';
import type { FileHeadersOutcome } from './static-files.ts';

export { type DeployRefusalCode, DeployRefusalError } from './refusal.ts';

/**
 * A deployment made from its build in one process, as two calls — `stageDeployment`, which imports
 * the build's shells, seeds its runtime cache and assembles its manifest, and `publishDeployment`,
 * which stores and places what the manifest names and hands back the pointer that sends a site's
 * requests to it.
 *
 * Each writes what it writes in one go, and neither proves that every route answers: that is the
 * caller's to prove, before it writes the pointer that sends requests to the deployment. Every key
 * written is the one the edge and the cache read (`@stayingupwind/host/storage`).
 *
 * Each does as much in its one call as the build is large: a read of every blob (of a document's
 * twice, for its hints before anything is written), a write of every artifact, a seed of every
 * entry and, under a KV policy, a write and a read-back of every placement. Each step takes several
 * blobs at once (`eachBlob`), and has ended before the one that relies on it begins. That is for a
 * process that may make as many calls out as it needs — a command under Node, a local runner. A
 * host that deploys from a Worker, whose every invocation has a cap on them, calls neither: it
 * spreads the pure modules they are made of over invocations of its own — `shellsOf` (`./shells`)
 * to import, `cacheEntryIdsOf` and `seedEntriesOf` (`./cache-seed`) to seed in batches,
 * `assembleManifest` (`./manifest`) to assemble, and `shellPlacementsOf` (`./delivery`) to place.
 */

/** The build's blobs, by digest: where its upload left them, or the directory it was built in. */
export interface DeployBlobs {
  /**
   * Whether they are in the bucket already, where an upload leaves them (`blobs/<sha256>`), which
   * the edge serves files from and a Function reads a left-out output from. A build directory's
   * are not, and staging copies them there.
   */
  readonly uploaded: boolean;
  read(sha256: string): Promise<Uint8Array | undefined>;
}

/**
 * The bucket a deployment's artifacts and manifest go to. Written without a read back: every key is
 * a digest or an id, so a write that finds the same bytes already there changes nothing. Read when a
 * deployment is published, for everything the publication relies on, each checked against its name.
 */
export interface DeployBucket {
  get(key: string): Promise<Uint8Array | undefined>;
  put(key: string, value: Uint8Array | string, options: BucketPutOptions): Promise<void>;
}

export interface BucketPutOptions {
  readonly contentType: string;
  readonly customMetadata?: Readonly<Record<string, string>> | undefined;
}

/**
 * The namespace the edge reads a deployment by: its placed shells and its manifest. Read back after
 * each write a publication relies on.
 */
export interface DeployNamespace {
  get(key: string): Promise<Uint8Array | undefined>;
  put(
    key: string,
    value: Uint8Array | string,
    metadata?: Readonly<Record<string, unknown>>,
  ): Promise<void>;
}

/** The cache authority's control entrypoint, as a deploy seeds a deployment's scope through it. */
export interface DeployCache {
  seedScope(input: SeedScopeInput): Promise<SeedScopeResult>;
  seedEntries(input: SeedEntriesInput): Promise<SeedEntriesResult>;
}

/**
 * Where a deployment comes from and goes: its build's blobs, the stores the edge reads, and the
 * authority of its runtime cache — absent for a host that runs none, whose deployments are then
 * served from their shells alone.
 */
export interface DeployTarget {
  readonly blobs: DeployBlobs;
  readonly bucket: DeployBucket;
  readonly edgeState: DeployNamespace;
  readonly cache?: DeployCache | undefined;
}

export interface StageInput {
  /** Publish smaller manifests for individual request kinds alongside the canonical one. */
  readonly requestManifestViews?: boolean | undefined;
  /** Opt into schema 9 when smaller, after the host's serving and rollback readers support it. */
  readonly compactManifestTables?: boolean | undefined;
  /** Permit the schema-10 representation of split exact paths when it saves bytes. */
  readonly compactExactPaths?: boolean | undefined;
  readonly bundle: DeploymentBundle;
  /** The bundle as it was stored, which the deployment's fingerprint is the digest of. */
  readonly json: string;
  /** The deployment served before this one, whose `_next/static` files stay; none for a first. */
  readonly previous?: DeploymentBundle | undefined;
  readonly projectId: string;
  readonly runId: string;
  readonly originHost: string;
  readonly environment: CacheEnvironment;
  /** Whose the deployment is, as the host names its owners. */
  readonly owner: string;
  /** The deployment's Functions, as the host runs them. */
  readonly app: AppRuntime;
  /** The CSP source that authorises the recovery script a failed continuation ends in. */
  readonly recoverySource: string;
  /** What the host's history adds to the scope's seed (`ScopeHistory`); nothing, by default. */
  readonly history?: Omit<SeedScopeInput, 'scope'> | undefined;
  readonly now: () => number;
}

export interface StagedDeployment {
  readonly manifestViews?: PublishedManifestViews | undefined;
  readonly manifest: ProjectManifest;
  readonly manifestId: string;
  /** The manifest as it is stored, which its id is the digest of. */
  readonly serialized: string;
  /** What the deployment's Functions open its scope of the runtime cache with; none without one. */
  readonly token: string | undefined;
  /**
   * Every blob of the build staging checked (`stageBlobs`), which its cache entries and Functions
   * read from the bucket: a publication reads each again, as it stands then.
   */
  readonly blobs: readonly BlobRef[];
  /**
   * Whether the manifest's files store the headers the rules of `next.config` set on them, and why
   * not where they were left out (`FileHeadersOutcome`, of the assembly): the deployment is staged
   * all the same, and a deployer whose edge does not judge every rule on each request
   * (`judgesEveryHeaderRule`) tells its user that its files answer without them.
   */
  readonly fileHeaders: FileHeadersOutcome;
}

/** Entries per call: within `MAX_SEED_BATCH`, and as many as a failed call has to send again. */
const SEED_BATCH = 100;
const KIB = 1024;
/** The most of a key's metadata Workers KV keeps, as JSON. */
const MAX_KV_METADATA_BYTES = KIB;
const MAX_BUCKET_METADATA_KIB = 8;
/** The most of an object's custom metadata the bucket keeps, its keys and values together. */
const MAX_BUCKET_METADATA_BYTES = MAX_BUCKET_METADATA_KIB * KIB;

function isoOf(ms: number): string {
  // eslint-disable-next-line unicorn/prefer-temporal -- Temporal is not available in the Workers runtime.
  return new Date(ms).toISOString();
}

/** Bytes as a build or a manifest names them: by their digest, and their length. */
export interface BlobRef {
  readonly sha256: string;
  readonly byteLength: number;
}

/**
 * Whether `bytes` are the ones `ref` names. Every key here is a digest, so bytes written under one
 * they are not would be taken for the blob they claim to be by every deployment that names it.
 */
async function holds(bytes: Uint8Array, ref: BlobRef): Promise<boolean> {
  return bytes.byteLength === ref.byteLength && (await sha256Hex(bytes)) === ref.sha256;
}

/**
 * A blob the build names, as the build names it; the refusal of a build that did not upload it, or
 * whose upload or directory holds other bytes under its name.
 */
async function blobOf(blobs: DeployBlobs, ref: BlobRef): Promise<Uint8Array> {
  const bytes = await blobs.read(ref.sha256);
  if (bytes === undefined) {
    throw new DeployRefusalError(`blob ${ref.sha256} was not uploaded`, { code: 'bundle_invalid' });
  }
  if (!(await holds(bytes, ref))) {
    throw new DeployRefusalError(`blob ${ref.sha256} holds other bytes than the build names`, {
      code: 'bundle_invalid',
    });
  }
  return bytes;
}

/**
 * Every blob of the build the edge or a Function reads from the bucket — each prerender's body and
 * postponed state, and each file — checked against its digest, and copied where an upload leaves it
 * for a build read from where it was built. A build found uploaded is checked all the same: a blob
 * it names that is missing or other bytes would fail a read the deployment's Functions or its cache
 * make after it was published. Function modules are not among them: a host deploys its Functions.
 */
async function stageBlobs(target: DeployTarget, input: StageInput): Promise<BlobRef[]> {
  const { bundle } = input;
  // Read routed bodies when importing their artifacts, so the same bytes supply both stores.
  const shells = new Set(routedShells(target, input).map((shell) => shell.sha256));
  const refs = [
    ...bundle.prerenders.flatMap((prerender) => [prerender.body, prerender.postponed]),
    ...bundle.staticFiles.map((file) => file.blob),
  ];
  const checked = new Map<string, BlobRef>();
  const others: Pick<ShellToEncode, 'byteLength' | 'contentType' | 'sha256'>[] = [];
  for (const ref of refs) {
    if (ref === undefined || checked.has(ref.sha256)) {
      continue;
    }
    checked.set(ref.sha256, { sha256: ref.sha256, byteLength: ref.byteLength });
    if (!shells.has(ref.sha256)) {
      others.push(ref);
    }
  }
  await eachBlob(others, async (ref) => {
    const bytes = await blobOf(target.blobs, ref);
    if (!target.blobs.uploaded) {
      await target.bucket.put(blobObjectKey(ref.sha256), bytes, { contentType: ref.contentType });
    }
  });
  await importShells(target, input);
  return [...checked.values()];
}

/** How much of the bucket's allowance for an object's custom metadata `metadata` takes, in bytes. */
function bucketMetadataBytes(metadata: Readonly<Record<string, string>>): number {
  let bytes = 0;
  for (const [key, value] of Object.entries(metadata)) {
    bytes += encodeUtf8(key).byteLength + encodeUtf8(value).byteLength;
  }
  return bytes;
}

/**
 * What an artifact is stored in the bucket with: what it is, where and when it was captured, and
 * the route it was first captured from — provenance, which nothing reads to serve it. Where that
 * route's pathname would take the metadata past what the bucket keeps of it
 * (`MAX_BUCKET_METADATA_BYTES`) and fail the write, the route is left out; and where the origin's
 * host, which the input bounds no more than a bundle does a pathname, still would, so is that. What
 * is left, a kind, a length, a deployment id and a time, always fits.
 */
function bucketMetadataOf(
  shell: ShellToEncode,
  input: StageInput,
): Readonly<Record<string, string>> {
  const described = { kind: shell.kind, byteLength: String(shell.byteLength) };
  const captured = { deploymentId: input.bundle.deploymentId, capturedAt: isoOf(input.now()) };
  const origin = { sourceOriginHost: input.originHost };
  const kept = [
    { ...described, sourcePath: shell.sourcePath, ...origin, ...captured },
    { ...described, ...origin, ...captured },
  ].find((metadata) => bucketMetadataBytes(metadata) <= MAX_BUCKET_METADATA_BYTES);
  return kept ?? { ...described, ...captured };
}

/**
 * The build's shells, prefetch segments, whole payloads and Pages Router props of the pages the
 * manifest routes, as it routes them (`routedPages`): without a runtime cache, none of a page the
 * build finished, which the manifest leaves to the Function. Staging asks for them ahead of the
 * assembly, for their hints, and so refuses a build whose routing patterns cost too much as the
 * assembly would.
 */
function routedShells(target: DeployTarget, input: StageInput): ShellToEncode[] {
  const servable = routedPages(target.cache !== undefined);
  return refusingCostlyPatterns(() => shellsOf(input.bundle, servable));
}

/**
 * The hints each document's head names, by its digest, read before anything is written: the
 * manifest they go into is assembled, and refused where it is too large, first. Only a document has
 * a head to read hints from: a segment or a payload is an RSC payload, and a page's props are JSON.
 */
async function preloadsOf(
  target: DeployTarget,
  input: StageInput,
): Promise<Record<string, string[]>> {
  const preloads: Record<string, string[]> = {};
  const documents = routedShells(target, input).filter((shell) => shell.kind === DOCUMENT_KIND);
  await eachBlob(documents, async (shell) => {
    const links = scanPreloadLinks(await blobOf(target.blobs, shell));
    if (links.length > 0) {
      preloads[shell.sha256] = links;
    }
  });
  return preloads;
}

/**
 * The routed shells, kept where the edge reads an artifact from (`artifacts/<sha256>`). A document
 * is read again here, after its hints were (`preloadsOf`), rather than each held from then on: a
 * build's documents together may be far larger than the process should hold at once.
 */
async function importShells(target: DeployTarget, input: StageInput): Promise<void> {
  await eachBlob(routedShells(target, input), async (shell) => {
    const bytes = await blobOf(target.blobs, shell);
    if (!target.blobs.uploaded) {
      await target.bucket.put(blobObjectKey(shell.sha256), bytes, {
        contentType: shell.contentType,
      });
    }
    // As what it is: a segment or a payload is an RSC payload, and a page's props are JSON.
    await target.bucket.put(r2ArtifactKey(shell.sha256), bytes, {
      contentType: shell.contentType,
      customMetadata: bucketMetadataOf(shell, input),
    });
  });
}

/** The deployment's scope, and the build's generation of every entry; the scope's token back. */
async function seedCache(cache: DeployCache, input: StageInput): Promise<string> {
  const { bundle } = input;
  const scopeId = bundle.deploymentId;
  const seeded = await cache.seedScope({
    ...input.history,
    scope: seedScopeOf({
      deploymentId: scopeId,
      projectId: input.projectId,
      environment: input.environment,
      buildId: bundle.buildId,
      owner: input.owner,
    }),
  });
  if (seeded.kind === 'conflict') {
    throw new DeployRefusalError(seeded.reason, { code: 'cache_scope_conflict' });
  }
  // Classified once for every batch: a bundle of many prerenders is many batches.
  const byId = cacheEntriesOf(bundle);
  const ids = [...byId.keys()];
  const context = { scopeId, generatedAt: seededGenerationAt(bundle, input.now()) };
  for (let batchIndex = 0; batchIndex * SEED_BATCH < ids.length; batchIndex += 1) {
    const batch = ids.slice(batchIndex * SEED_BATCH, (batchIndex + 1) * SEED_BATCH);
    const entries = await seedEntriesOf(bundle, batch, context, byId);
    await cache.seedEntries({ scopeId, batchIndex, entries });
  }
  return seeded.token;
}

/**
 * Stage a deployment, before anything of it is published: the build's fingerprint taken, its
 * manifest assembled, and only then its blobs uploaded where they are not yet, its shells imported
 * and its runtime cache seeded. Nothing the edge reads by a manifest has been written yet, so a
 * refusal here leaves nothing to serve; and a build refused for its manifest leaves nothing written
 * at all.
 *
 * No renderings: a host that compresses its shells ahead of a request passes them to
 * `assembleManifest` itself; these leave the edge to send each shell as it was stored.
 */
export async function stageDeployment(
  target: DeployTarget,
  input: StageInput,
): Promise<StagedDeployment> {
  const { bundle } = input;
  // The Functions the manifest and the pointer name are where the edge sends the deployment's
  // requests, and the id they carry is the scope it tells them of (`AppRuntime.deploymentId`):
  // another deployment's would answer this one's requests, under a scope it was not seeded in.
  if (input.app.deploymentId !== bundle.deploymentId) {
    throw new DeployRefusalError(
      `the Functions handed in are ${input.app.deploymentId}'s, not ${bundle.deploymentId}'s`,
      { code: 'bundle_invalid' },
    );
  }
  // Nor may they leave out one a split build places routes in, which the assembly would refuse
  // only once the build's documents were read for their hints.
  const unreachable = unreachableFunctions(input);
  if (unreachable !== undefined) {
    throw new DeployRefusalError(unreachable, { code: 'bundle_invalid' });
  }
  // A build outside the adapter's range gets nothing of what a host serves (`NextSupport`), and is
  // refused here, before anything is read, rather than by the assembly once its documents are; one
  // with limited support is deployed as any is. The assembly is not told the version was judged
  // (`nextVersionJudged`): that is for a deployment a host already holds, and this one is new.
  const unsupported = unsupportedNext(input);
  if (unsupported !== undefined) {
    throw new DeployRefusalError(unsupported, { code: 'bundle_invalid' });
  }
  const fingerprint = await deploymentFingerprintOf(bundle, input.json, isoOf(input.now()));
  // Assembled before anything is written. A manifest too large to publish (`oversizedManifest`) is
  // the build's, and is refused with no blob copied, no shell imported and no scope seeded on the
  // cache's authority, which no pointer would ever name. Nothing assembled reads what is written.
  const preloads = await preloadsOf(target, input);
  const assembled = await assembleManifest({
    bundle,
    previous: input.previous,
    projectId: input.projectId,
    runId: input.runId,
    originHost: input.originHost,
    deploymentId: bundle.deploymentId,
    fingerprint,
    app: input.app,
    generatedAt: isoOf(input.now()),
    encodings: new Map(),
    preloads,
    recoverySource: input.recoverySource,
    runtimeCache: target.cache !== undefined,
    compactManifestTables: input.compactManifestTables,
    requestManifestViews: input.requestManifestViews,
    compactExactPaths: input.compactExactPaths,
  });
  if (assembled.kind === 'refused') {
    throw new DeployRefusalError(assembled.reason, { code: 'bundle_invalid' });
  }
  const blobs = await stageBlobs(target, input);
  const token = target.cache === undefined ? undefined : await seedCache(target.cache, input);
  const { manifest, manifestId, manifestViews, serialized, fileHeaders } = assembled;
  return {
    manifest,
    manifestId,
    ...(manifestViews !== undefined && { manifestViews }),
    serialized,
    token,
    blobs,
    fileHeaders,
  };
}

/**
 * An object a publication relies on, as the bucket holds it now: there, and holding the bytes its
 * digest names. A staged deployment may be published long after it was staged, and long after the
 * directory it was built in went, so what it relies on is read as it stands then.
 */
async function storedAs(
  target: DeployTarget,
  key: string,
  ref: BlobRef,
  what: string,
): Promise<Uint8Array> {
  const bytes = await target.bucket.get(key);
  if (bytes === undefined) {
    throw new DeployRefusalError(`${what} ${ref.sha256} is no longer stored`, {
      code: 'bundle_invalid',
    });
  }
  if (!(await holds(bytes, ref))) {
    throw new DeployRefusalError(`${what} ${ref.sha256} holds other bytes than its name`, {
      code: 'bundle_invalid',
    });
  }
  return bytes;
}

/**
 * What an artifact is placed in KV with: what it is, and the route it was first captured from —
 * none of which anything reads to serve it, the edge reading the value alone. Where that route's
 * pathname would take the metadata past what KV keeps of it (`MAX_KV_METADATA_BYTES`) and fail the
 * write, the route is left out; and where the content type, which a bundle bounds no more than a
 * pathname, still would, so is that. What is left, a digest, a length and an encoding, always fits.
 */
function kvMetadataOf(
  unit: Pick<ShellPlacement, 'byteLength' | 'contentType' | 'sha256'> & {
    readonly encoding: string;
  },
  sourcePath: string,
): Readonly<Record<string, unknown>> {
  const { contentType, byteLength, sha256, encoding } = unit;
  const kept = [
    { contentType, byteLength, sha256, sourcePath, encoding },
    { contentType, byteLength, sha256, encoding },
  ].find((metadata) => encodeUtf8(JSON.stringify(metadata)).byteLength <= MAX_KV_METADATA_BYTES);
  return kept ?? { byteLength, sha256, encoding };
}

/**
 * A shell, and each rendering of it the manifest names, placed where the policy's shell backend
 * reads them from: in KV beside the edge's other state, from the artifacts staging and whatever
 * compressed them stored, or nowhere new under an R2 policy, where those artifacts are the
 * placement. Either way each artifact is read as it is now (`storedAs`). A manifest that names a
 * rendering serves it to a client that asks for its encoding, so one not placed is a request the
 * edge cannot answer from what it promised.
 */
async function placeShell(
  target: DeployTarget,
  backend: ShellBackendId,
  shell: ShellPlacement,
): Promise<void> {
  const units = [{ ...shell, encoding: 'identity' as const }, ...shell.renderings];
  for (const unit of units) {
    const bytes = await storedAs(target, r2ArtifactKey(unit.sha256), unit, 'artifact');
    if (backend === 'r2') {
      continue;
    }
    const key = kvArtifactKey(unit.sha256);
    await target.edgeState.put(key, bytes, kvMetadataOf(unit, shell.sourcePath));
    await readBack((written) => target.edgeState.get(written), key, unit);
  }
}

/**
 * What a publication adds to what was staged. The site and the Functions a pointer names are the
 * staged manifest's own, so that a pointer can never name an origin its manifest was not built for —
 * which the edge would answer by passing every request through.
 */
export interface PublishInput {
  /**
   * What the edge delivers the deployment under: its backends, holds and lifetimes. Named by the
   * pointer and read for its backends, and not written: an id names one policy for good, to every
   * pointer and every isolate that holds it, and the edge's namespace offers no write that could
   * refuse a second policy under it. So publishing a policy (`policy:<id>`) is the host's, once,
   * where it can keep that promise — behind a write that refuses an id already taken.
   */
  readonly policy: DeliveryPolicy;
  readonly cspNonce?: boolean | undefined;
  readonly cspNonceMode?: CspNonceMode | undefined;
  readonly cspStrictDynamic?: boolean | undefined;
  readonly now: () => number;
}

/**
 * Every blob a publication relies on, where it is read from (`blobs/<sha256>`) and as its digest
 * names it (`storedAs`): each the build's cache entries and Functions read (`StagedDeployment.blobs`),
 * and each file the manifest serves. A staged deployment may be published long after it was staged,
 * and the edge does not hash a file it serves. The files take in those the deployment before built,
 * by their own entries and beside this build's (`previous`), which its documents still open ask for:
 * a deployment staged with a `previous` whose files this bucket does not hold is refused, to be
 * staged without it or once they are stored.
 */
async function requireBlobs(
  target: DeployTarget,
  staged: readonly BlobRef[],
  manifest: ProjectManifest,
): Promise<void> {
  const refs = new Map(staged.map((ref) => [ref.sha256, ref]));
  const files = Object.values(manifest.staticFiles ?? {});
  for (const file of files) {
    refs.set(file.sha256, file);
    if (file.previous !== undefined) {
      refs.set(file.previous.sha256, file.previous);
    }
  }
  await eachBlob(refs.values(), async (ref) => {
    await storedAs(target, blobObjectKey(ref.sha256), ref, 'blob');
  });
}

/**
 * A write a publication relies on, read back, before the pointer that would send requests to it
 * exists: a store that changed the value refuses the deployment. One that does not show it yet is
 * no fault of the deployment's — KV may answer a read from a copy it took before the write, a miss
 * among them, for as long as it keeps that copy — so the publication fails without a refusal, and
 * the same staged deployment is published again once the write shows.
 */
async function readBack(
  read: (key: string) => Promise<Uint8Array | undefined>,
  key: string,
  ref: BlobRef,
): Promise<void> {
  const bytes = await read(key);
  if (bytes === undefined) {
    throw new Error(`${key} does not show what was written to it yet; publish it again`);
  }
  if (!(await holds(bytes, ref))) {
    throw new DeployRefusalError(`${key} does not hold what was written to it`, {
      code: 'bundle_invalid',
    });
  }
}

/**
 * The manifest a staged deployment publishes, read from the bytes it stores: those bytes are what
 * the edge reads and checks against the id, so they, and not an object beside them, are what is
 * placed and pointed to. A manifest changed after staging is held to what staging held it to: its
 * bytes the digest of its id, a manifest the edge reads, and within what the edge holds
 * (`oversizedManifest`). Anything else is refused.
 */
async function manifestOf(
  staged: Pick<StagedDeployment, 'manifestId' | 'serialized'>,
): Promise<ProjectManifest> {
  if ((await sha256HexOfText(staged.serialized)) !== staged.manifestId) {
    throw new DeployRefusalError(`manifest ${staged.manifestId} is not the digest of its bytes`, {
      code: 'bundle_invalid',
    });
  }
  let manifest: ProjectManifest;
  try {
    manifest = parseProjectManifest(staged.serialized);
  } catch (error) {
    throw new DeployRefusalError(`manifest ${staged.manifestId} is not one the edge reads`, {
      code: 'bundle_invalid',
      cause: error,
    });
  }
  const refusal = oversizedManifest(manifest, staged.serialized);
  if (refusal !== undefined) {
    throw new DeployRefusalError(refusal, { code: 'bundle_invalid' });
  }
  return manifest;
}

async function storeBucketManifest(
  bucket: DeployBucket,
  id: string,
  serialized: string,
): Promise<void> {
  const key = r2ManifestKey(id);
  await bucket.put(key, serialized, { contentType: 'application/json' });
  await readBack((name) => bucket.get(name), key, {
    sha256: id,
    byteLength: encodeUtf8(serialized).byteLength,
  });
}

async function storeNamespaceManifest(
  kv: DeployNamespace,
  id: string,
  serialized: string,
): Promise<void> {
  const key = kvManifestKey(id);
  await kv.put(key, serialized);
  await readBack((name) => kv.get(name), key, {
    sha256: id,
    byteLength: encodeUtf8(serialized).byteLength,
  });
}

/**
 * Publish a staged deployment: the manifest stored, every shell it names placed, then the manifest
 * where the edge reads it — and the pointer that sends the site's requests to it, under its policy,
 * for the caller to write where its edge looks.
 *
 * A failure that is no `DeployRefusalError` is the store's — a write that threw, or one it does not
 * show yet (`readBack`) — and the same staged deployment can be published again: every write is
 * under a digest or an id.
 */
export async function publishDeployment(
  target: DeployTarget,
  staged: Pick<StagedDeployment, 'blobs' | 'manifestId' | 'serialized' | 'manifestViews'>,
  input: PublishInput,
): Promise<EdgePointer> {
  const unimplemented = unimplementedBackend(input.policy);
  if (unimplemented !== undefined) {
    throw new DeployRefusalError(`the edge reads nothing from ${unimplemented}`, {
      code: 'backend_unsupported',
    });
  }
  const reserved = reservedPolicyRefusal(input.policy);
  if (reserved !== undefined) {
    throw new DeployRefusalError(reserved, { code: 'policy_reserved' });
  }
  const manifest = await manifestOf(staged);
  const placements = shellPlacementsOf(manifest);
  const oversized = unplaceable(input.policy.shell.backend, placements);
  if (oversized !== undefined) {
    throw new DeployRefusalError(oversized, { code: 'backend_unsupported' });
  }
  const stored = await storedManifests(manifest, staged, input.cspNonce === true);
  await requireBlobs(target, staged.blobs, manifest);
  for (const [id, serialized] of stored.objects) {
    await storeBucketManifest(target.bucket, id, serialized);
  }
  await eachBlob(placements, (shell) => placeShell(target, input.policy.shell.backend, shell));
  for (const [id, serialized] of stored.objects) {
    await storeNamespaceManifest(target.edgeState, id, serialized);
  }
  const manifestViews = await publishDocumentViews(
    target.edgeState,
    stored,
    async ({ id, serialized }) => {
      await storeBucketManifest(target.bucket, id, serialized);
      await storeNamespaceManifest(target.edgeState, id, serialized);
    },
  );
  return edgePointerOf(
    { projectId: manifest.projectId, originHost: manifest.origin.host },
    {
      fingerprint: manifest.deployment,
      manifestId: staged.manifestId,
      manifestViews,
      requiresGate: manifest.gates !== undefined,
      policyId: input.policy.id,
      app: manifest.app,
      hasGates: manifest.gates === undefined ? undefined : true,
      cspNonce: input.cspNonce ?? false,
      cspNonceMode: input.cspNonceMode,
      cspStrictDynamic: input.cspStrictDynamic,
    },
    input.now(),
  );
}

/** A deployment staged and published in one call (`stageDeployment`, `publishDeployment`). */
export async function deployBundle(
  target: DeployTarget,
  input: Pick<PublishInput, 'cspNonce' | 'cspNonceMode' | 'cspStrictDynamic' | 'policy'> &
    StageInput,
): Promise<{ readonly staged: StagedDeployment; readonly pointer: EdgePointer }> {
  const staged = await stageDeployment(target, input);
  return { staged, pointer: await publishDeployment(target, staged, input) };
}
