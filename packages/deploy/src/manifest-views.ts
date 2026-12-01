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

interface StoredView {
  readonly id: string;
  readonly serialized: string;
}

export type PublishedManifestViews = Partial<Record<ManifestKind, StoredView>>;

/**
 * The marker is on every request's pointer, even when a Flight request shares the raw document.
 * Keep the admitted raw projections usable if their savings cannot cover the extra field.
 */
export function encodePublishedDocumentView(
  canonical: string,
  views: PublishedManifestViews,
): Uint8Array<ArrayBuffer> | undefined {
  if (views.document === undefined) return;
  const ids: Partial<Record<ManifestKind, string>> = {};
  let largestView = 0;
  for (const kind of REQUEST_MANIFEST_KINDS) {
    const view = views[kind];
    if (view === undefined) continue;
    ids[kind] = view.id;
    // Flight uses the raw document when it has no projection of its own.
    if (kind !== 'document' || views.flight === undefined) {
      largestView = Math.max(largestView, encodeUtf8(view.serialized).byteLength);
    }
  }
  const pointerBytes =
    JSON.stringify({ manifestViews: { ...ids, documentEncoding: 'br' } }).length - 1;
  const budget = encodeUtf8(canonical).byteLength - pointerBytes;
  if (largestView >= budget) return;
  const encoded = encodeDocumentManifestBrotli(views.document.serialized);
  return encoded !== undefined && encoded.byteLength < budget ? encoded : undefined;
}

/** Advertise the alternate KV key only after its contents expand to the selected document. */
export async function publishDocumentEncoding(
  kv: DeployNamespace,
  views: ManifestViews | undefined,
  staged: Pick<StagedDeployment, 'manifestViews' | 'serialized'>,
): Promise<ManifestViews | undefined> {
  const projections = staged.manifestViews;
  if (projections?.document === undefined || views?.document !== projections.document.id)
    return views;
  const { document } = projections;
  try {
    const encoded = encodePublishedDocumentView(staged.serialized, projections);
    if (encoded === undefined) return views;
    const key = kvBrotliManifestKey(document.id);
    await kv.put(key, encoded);
    const stored = await kv.get(key);
    if (
      stored !== undefined &&
      (await sha256Hex(decodeDocumentManifestBrotli(stored))) === document.id
    ) {
      return { ...views, documentEncoding: 'br' };
    }
  } catch {
    // Raw views have already been verified in both stores and are independently usable.
    return views;
  }
  return views;
}

function projectedRoute(route: RouteEntry, kind: ManifestKind): RouteEntry {
  const dropSegments = kind !== 'segment' && route.segments !== undefined;
  const dropDocument =
    kind !== 'document' && (route.shellEncodings !== undefined || route.preloads !== undefined);
  if (!dropSegments && !dropDocument) return route;
  const next = { ...route };
  if (dropSegments) delete next.segments;
  if (dropDocument) {
    delete next.shellEncodings;
    delete next.preloads;
  }
  return next;
}

/** Rebuild the storage tables from the retained fields, including schema 10's packed paths. */
function projectedManifest(
  manifest: ProjectManifest,
  kind: ManifestKind,
): ProjectManifest | undefined {
  const routes: ProjectManifest['routes'] = {};
  let changed = false;
  for (const [key, route] of Object.entries(manifest.routes)) {
    const next = projectedRoute(route, kind);
    changed ||= next !== route;
    routes[key] = next;
  }
  if (kind !== 'document' && manifest.documentRewriteHint !== undefined) {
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
  for (const kind of REQUEST_MANIFEST_KINDS) {
    // Every visitor reads the pointer. RSC-only savings cannot pay for a larger HTML navigation.
    if (kind !== 'document' && views.document === undefined) return undefined;
    const projected = projectedManifest(manifest, kind);
    if (projected === undefined) continue;
    const serialized = serializeManifest(projected);
    const bytes = encodeUtf8(serialized).byteLength;
    // Include the comma adding manifestViews to a pointer with existing fields.
    const referenceBytes =
      JSON.stringify({ manifestViews: { ...ids, [kind]: '' } }).length - 1 + SHA256_HEX_LENGTH;
    const savedBytes = Math.min(leastSavedBytes, canonicalBytes - bytes);
    if (savedBytes <= referenceBytes) continue;
    const id = await sha256HexOfText(serialized);
    let view = distinct.get(id);
    if (view === undefined) {
      // Stored references share objects only after decoding; admission measures the graph an isolate holds.
      const parsed: unknown = JSON.parse(serialized);
      if (
        oversizedManifest(fromStoredManifest(parsed) as ProjectManifest, serialized) !== undefined
      )
        continue;
      view = { id, serialized };
      distinct.set(id, view);
    }
    views[kind] = view;
    ids[kind] = id;
    leastSavedBytes = savedBytes;
  }
  return distinct.size === 0 ? undefined : views;
}

/** Only projections of the verified canonical bytes may be advertised under a request kind. */
export async function storedManifests(
  manifest: ProjectManifest,
  staged: Pick<StagedDeployment, 'manifestId' | 'serialized' | 'manifestViews'>,
): Promise<{ objects: Map<string, string>; manifestViews?: ManifestViews }> {
  const objects = new Map([[staged.manifestId, staged.serialized]]);
  if (staged.manifestViews === undefined) return { objects };
  if (staged.manifestViews.document === undefined) {
    throw new DeployRefusalError('staged request manifests are missing the document view', {
      code: 'bundle_invalid',
    });
  }
  const expected = await requestViewsOf(manifest, staged.serialized);
  const ids: Partial<Record<ManifestKind, string>> = {};
  for (const kind of REQUEST_MANIFEST_KINDS) {
    const candidate = staged.manifestViews[kind];
    if (candidate === undefined) continue;
    const view = expected?.[kind];
    if (view?.id !== candidate.id || candidate.serialized !== view.serialized) {
      throw new DeployRefusalError(
        `staged ${kind} manifest differs from the canonical projection`,
        { code: 'bundle_invalid' },
      );
    }
    ids[kind] = view.id;
    objects.set(view.id, view.serialized);
  }
  return objects.size === 1 ? { objects } : { objects, manifestViews: ids };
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
