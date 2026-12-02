import { SHA256_HEX_LENGTH, sha256Hex, sha256HexOfText } from '@stayingupwind/core/artifact';
import {
  fromStoredManifest,
  type ManifestViews,
  type ProjectManifest,
  type RouteEntry,
  serializeManifest,
} from '@stayingupwind/core/manifest';
import { encodeUtf8 } from '@stayingupwind/core/util';
import {
  decodeDocumentManifestBrotli,
  encodeDocumentManifestBrotli,
} from '@stayingupwind/host/manifest-brotli';
import { kvBrotliManifestKey } from '@stayingupwind/host/storage';

import type { DeployNamespace, StagedDeployment } from './deploy.ts';
import { oversizedManifest } from './manifest-size.ts';
import { DeployRefusalError } from './refusal.ts';

const REQUEST_MANIFEST_KINDS = ['document', 'segment', 'flight'] as const;
type ManifestKind = (typeof REQUEST_MANIFEST_KINDS)[number];
const PUBLICATION_KINDS = [...REQUEST_MANIFEST_KINDS, 'nonceDocument'] as const;
type DocumentKind = 'document' | 'nonceDocument';

interface StoredView {
  readonly id: string;
  readonly serialized: string;
}

/** nonceDocument is an alternate for the document slot, never an additional pointer field. */
export type PublishedManifestViews = Partial<Record<ManifestKind | 'nonceDocument', StoredView>>;

function selectedIds(
  views: PublishedManifestViews,
  kind: DocumentKind,
  brotli: boolean,
): ManifestViews | undefined {
  const document = views[kind];
  if (document === undefined) return;
  return {
    document: document.id,
    ...(views.segment !== undefined && { segment: views.segment.id }),
    ...(views.flight !== undefined && { flight: views.flight.id }),
    ...(brotli && { documentEncoding: 'br' }),
  };
}

function pointerBytes(views: ManifestViews | undefined): number {
  return views === undefined ? 0 : JSON.stringify({ manifestViews: views }).length - 1;
}

/** Compare the two actual reads, including any optional encoding that survived verification. */
export function preferNonceDocument(
  canonical: string,
  views: PublishedManifestViews,
  documentBrotliBytes?: number,
  nonceBrotliBytes?: number,
): boolean {
  if (views.nonceDocument === undefined) return false;
  const normalBytes =
    documentBrotliBytes ?? encodeUtf8(views.document?.serialized ?? canonical).byteLength;
  const nonceBytes = nonceBrotliBytes ?? encodeUtf8(views.nonceDocument.serialized).byteLength;
  return (
    nonceBytes + pointerBytes(selectedIds(views, 'nonceDocument', nonceBrotliBytes !== undefined)) <
    normalBytes + pointerBytes(selectedIds(views, 'document', documentBrotliBytes !== undefined))
  );
}

/**
 * The marker is on every request's pointer, even when a Flight request shares the raw document.
 * Keep the admitted raw projections usable if their savings cannot cover the extra field.
 */
export function encodePublishedDocumentView(
  canonical: string,
  views: PublishedManifestViews,
  documentKind: DocumentKind = 'document',
): Uint8Array<ArrayBuffer> | undefined {
  const document = views[documentKind];
  if (document === undefined) return;
  let largestView = 0;
  for (const kind of REQUEST_MANIFEST_KINDS) {
    const view = kind === 'document' ? document : views[kind];
    if (view === undefined) continue;
    // Flight uses the raw document when it has no projection of its own.
    if (kind !== 'document' || views.flight === undefined) {
      largestView = Math.max(largestView, encodeUtf8(view.serialized).byteLength);
    }
  }
  const budget =
    encodeUtf8(canonical).byteLength - pointerBytes(selectedIds(views, documentKind, true));
  if (largestView >= budget) return;
  const encoded = encodeDocumentManifestBrotli(document.serialized);
  return encoded !== undefined && encoded.byteLength < budget ? encoded : undefined;
}

/** Advertise the alternate KV key only after its contents expand to the selected document. */
async function publishDocumentEncoding(
  kv: DeployNamespace,
  canonical: string,
  views: PublishedManifestViews,
  kind: DocumentKind,
): Promise<number | undefined> {
  const document = views[kind];
  if (document === undefined) return;
  try {
    const encoded = encodePublishedDocumentView(canonical, views, kind);
    if (encoded === undefined) return;
    const key = kvBrotliManifestKey(document.id);
    await kv.put(key, encoded);
    const stored = await kv.get(key);
    if (
      stored?.byteLength === encoded.byteLength &&
      (await sha256Hex(decodeDocumentManifestBrotli(stored))) === document.id
    ) {
      return stored.byteLength;
    }
  } catch {
    // Raw views have already been verified in both stores and are independently usable.
  }
  return undefined;
}

function routerView(kind: keyof PublishedManifestViews): boolean {
  return kind === 'segment' || kind === 'flight';
}

function projectedRoute(route: RouteEntry, kind: keyof PublishedManifestViews): RouteEntry {
  const dropSegments = kind !== 'segment' && route.segments !== undefined;
  const dropEncodings = kind !== 'document' && route.shellEncodings !== undefined;
  const dropPreloads = routerView(kind) && route.preloads !== undefined;
  if (!dropSegments && !dropEncodings && !dropPreloads) return route;
  const next = { ...route };
  if (dropSegments) delete next.segments;
  if (dropEncodings) delete next.shellEncodings;
  if (dropPreloads) delete next.preloads;
  return next;
}

/** Rebuild the storage tables from the retained fields, including schema 10's packed paths. */
function projectedManifest(
  manifest: ProjectManifest,
  kind: keyof PublishedManifestViews,
): ProjectManifest | undefined {
  if (
    kind === 'nonceDocument' &&
    Object.values(manifest.routes).every((route) => route.shellEncodings === undefined)
  )
    return;
  const routes: ProjectManifest['routes'] = {};
  let changed = false;
  for (const [key, route] of Object.entries(manifest.routes)) {
    const next = projectedRoute(route, kind);
    changed ||= next !== route;
    routes[key] = next;
  }
  if (routerView(kind) && manifest.documentRewriteHint !== undefined) {
    const projected = { ...manifest, routes };
    delete projected.documentRewriteHint;
    return projected;
  }
  return changed ? { ...manifest, routes } : undefined;
}

/**
 * Admit the document first. Every selected representation must save more than the total bytes its
 * pointer gains, including references to the other request kinds.
 */
async function requestViewsOf(
  manifest: ProjectManifest,
  canonical: string,
): Promise<PublishedManifestViews | undefined> {
  const canonicalBytes = encodeUtf8(canonical).byteLength;
  const views: PublishedManifestViews = {};
  const distinct = new Map<string, StoredView>();
  const ids: Partial<Record<ManifestKind, string>> = {};
  let leastSavedBytes = Infinity;
  async function admit(kind: keyof PublishedManifestViews): Promise<void> {
    const projected = projectedManifest(manifest, kind);
    if (projected === undefined) return;
    const serialized = serializeManifest(projected);
    const bytes = encodeUtf8(serialized).byteLength;
    // Include the comma adding manifestViews to a pointer with existing fields.
    const wireKind = kind === 'nonceDocument' ? 'document' : kind;
    const referenceBytes =
      JSON.stringify({ manifestViews: { ...ids, [wireKind]: '' } }).length - 1 + SHA256_HEX_LENGTH;
    const savedBytes = Math.min(leastSavedBytes, canonicalBytes - bytes);
    if (savedBytes <= referenceBytes) return;
    const id = await sha256HexOfText(serialized);
    let view = distinct.get(id);
    if (view === undefined) {
      // Stored references share objects only after decoding; admission measures the graph an isolate holds.
      const parsed: unknown = JSON.parse(serialized);
      if (
        oversizedManifest(fromStoredManifest(parsed) as ProjectManifest, serialized) !== undefined
      )
        return;
      view = { id, serialized };
      distinct.set(id, view);
    }
    views[kind] = view;
    ids[wireKind] = id;
    leastSavedBytes = savedBytes;
  }
  await admit('document');
  // Every visitor reads the pointer. RSC-only savings cannot pay for a larger HTML navigation.
  if (views.document !== undefined) {
    await admit('segment');
    await admit('flight');
  }
  try {
    await admit('nonceDocument');
  } catch {
    // This alternative only replaces a document that the publisher can already serve.
  }
  return distinct.size === 0 ? undefined : views;
}

interface StoredManifests {
  readonly canonical: string;
  readonly objects: Map<string, string>;
  readonly views?: PublishedManifestViews;
}

/** Only projections of the verified canonical bytes may be advertised under a request kind. */
export async function storedManifests(
  manifest: ProjectManifest,
  staged: Pick<StagedDeployment, 'manifestId' | 'serialized' | 'manifestViews'>,
): Promise<StoredManifests> {
  const objects = new Map([[staged.manifestId, staged.serialized]]);
  const canonical = staged.serialized;
  if (staged.manifestViews === undefined) return { canonical, objects };
  const candidates = staged.manifestViews;
  const { document, nonceDocument, flight, segment } = candidates;
  if (
    document === undefined &&
    (nonceDocument === undefined || flight !== undefined || segment !== undefined)
  ) {
    throw new DeployRefusalError('staged request manifests are missing the document view', {
      code: 'bundle_invalid',
    });
  }
  const expected = await requestViewsOf(manifest, canonical);
  const views: PublishedManifestViews = {};
  for (const kind of PUBLICATION_KINDS) {
    const candidate = candidates[kind];
    if (candidate === undefined) continue;
    const view = expected?.[kind];
    if (view?.id !== candidate.id || candidate.serialized !== view.serialized) {
      if (kind === 'nonceDocument') continue;
      throw new DeployRefusalError(
        `staged ${kind} manifest differs from the canonical projection`,
        { code: 'bundle_invalid' },
      );
    }
    views[kind] = view;
    if (kind !== 'nonceDocument') objects.set(view.id, view.serialized);
  }
  return { canonical, objects, views };
}

/** Use the least expensive verified document allowed by the pointer's effective nonce policy. */
export async function publishDocumentViews(
  kv: DeployNamespace,
  { canonical, objects, views }: StoredManifests,
  cspNonce: boolean,
  writeRaw: (document: StoredView) => Promise<void>,
): Promise<ManifestViews | undefined> {
  if (views === undefined) return;
  const documentBytes = await publishDocumentEncoding(kv, canonical, views, 'document');
  const normal = selectedIds(views, 'document', documentBytes !== undefined);
  const { nonceDocument } = views;
  if (nonceDocument === undefined) return normal;
  if (!objects.has(nonceDocument.id)) {
    try {
      await writeRaw(nonceDocument);
    } catch {
      return normal;
    }
  }
  const nonceBytes = await publishDocumentEncoding(kv, canonical, views, 'nonceDocument');
  if (!cspNonce || !preferNonceDocument(canonical, views, documentBytes, nonceBytes)) return normal;
  return selectedIds(views, 'nonceDocument', nonceBytes !== undefined);
}

/** Keep projection construction and the pointer field off the default publication path. */
export async function requestManifestFields(
  manifest: ProjectManifest,
  serialized: string,
  enabled: boolean | undefined,
): Promise<{ manifestViews?: PublishedManifestViews }> {
  if (enabled !== true) return {};
  const manifestViews = await requestViewsOf(manifest, serialized);
  return manifestViews === undefined ? {} : { manifestViews };
}
