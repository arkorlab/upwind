import { kvArtifactKey, r2ArtifactKey, sha256Hex } from '@stayingupwind/core/artifact';
import {
  buildProjectManifest,
  computeManifestId,
  serializeManifest,
} from '@stayingupwind/core/manifest';
import { DEFAULT_DELIVERY_POLICY, edgePointerSchema } from '@stayingupwind/host/delivery';
import { decodeDocumentManifestBrotli } from '@stayingupwind/host/manifest-brotli';
import { kvBrotliManifestKey, kvManifestKey, r2ManifestKey } from '@stayingupwind/host/storage';
import { assert, describe, expect, it, vi } from 'vitest';

import { type DeployTarget, publishDeployment } from '../src/deploy.ts';
import { publishDocumentViews, requestManifestFields } from '../src/manifest-views.ts';
import { edgePointerOf } from '../src/pointer.ts';

const GENERATED_AT = '2026-10-24T00:00:00.000Z';
const GENERATED_AT_MS = 1_792_800_000_000;
const PRIVATE_PATH = '/private';
const POINTER_KEY = 'pointer';

function storage(values: Map<string, Uint8Array>) {
  return {
    get: (key: string): Promise<Uint8Array | undefined> => Promise.resolve(values.get(key)),
    put: (key: string, value: Uint8Array | string): Promise<void> => {
      values.set(key, typeof value === 'string' ? new TextEncoder().encode(value) : value);
      return Promise.resolve();
    },
  };
}

async function publication(gated: boolean, withSegment = false, withEncodings = false) {
  const shell = new TextEncoder().encode('<html>the application</html>');
  const sha256 = await sha256Hex(shell);
  const segment = new TextEncoder().encode('0:["segment"]');
  const segmentId = await sha256Hex(segment);
  const rendering = new TextEncoder().encode('compressed shell fixture');
  const renderingId = await sha256Hex(rendering);
  const manifest = buildProjectManifest({
    projectId: 'site',
    runId: 'run_pointer_gate',
    generatedAt: GENERATED_AT,
    originHost: 'site.example',
    deployment: { assetSetHash: 'a'.repeat(64), observedAt: GENERATED_AT },
    app: { deploymentId: 'deployment', scriptName: 'site-app' },
    routes: [
      {
        pathname: PRIVATE_PATH,
        status: 200,
        shell: {
          sha256,
          byteLength: shell.byteLength,
          contentType: 'text/html; charset=utf-8',
          encoding: 'identity',
        },
        ...(withEncodings && {
          shellEncodings: {
            br: {
              sha256: renderingId,
              byteLength: rendering.byteLength,
              contentType: 'text/html',
              encoding: 'br' as const,
            },
          },
        }),
        ...(withSegment && {
          segments: {
            '/_tree/route-group/deeply-nested-section-layout': {
              artifact: {
                sha256: segmentId,
                byteLength: segment.byteLength,
                contentType: 'text/x-component',
                encoding: 'identity' as const,
              },
            },
          },
        }),
        headers: { 'content-type': 'text/html; charset=utf-8' },
        prerenderId: PRIVATE_PATH,
      },
    ],
    ...(gated && {
      gates: { [PRIVATE_PATH]: 'authorization' },
      gatedPathnames: { [PRIVATE_PATH]: PRIVATE_PATH },
    }),
  });
  const serialized = serializeManifest(manifest);
  const manifestId = await computeManifestId(manifest);
  const bucket = new Map<string, Uint8Array>([[r2ArtifactKey(sha256), shell]]);
  if (withSegment) bucket.set(r2ArtifactKey(segmentId), segment);
  if (withEncodings) bucket.set(r2ArtifactKey(renderingId), rendering);
  const namespace = new Map<string, Uint8Array>();
  const target: DeployTarget = {
    blobs: { uploaded: true, read: () => Promise.resolve(undefined) },
    bucket: storage(bucket),
    edgeState: storage(namespace),
  };
  return { manifest, manifestId, serialized, namespace, target, segment, segmentId };
}

function parsedPointer(stored: Uint8Array | undefined) {
  if (stored === undefined) throw new Error('published pointer missing');
  const json = new TextDecoder().decode(stored);
  const value: unknown = JSON.parse(json);
  return edgePointerSchema.parse(value);
}

describe('both independent gate markers of a freshly published pointer', () => {
  it.each([true, false])(
    'survives publication, pointer KV and schema parsing for gated=%s',
    async (gated) => {
      const subject = await publication(gated);
      const pointer = await publishDeployment(
        subject.target,
        { manifestId: subject.manifestId, serialized: subject.serialized, blobs: [] },
        { policy: DEFAULT_DELIVERY_POLICY, now: () => GENERATED_AT_MS },
      );
      const json = JSON.stringify(pointer);
      await subject.target.edgeState.put(POINTER_KEY, json);
      const stored = await subject.target.edgeState.get(POINTER_KEY);
      const parsed = parsedPointer(stored);
      const manifestKey = kvManifestKey(subject.manifestId);
      const storedManifest = subject.namespace.get(manifestKey);
      const manifestJson = new TextDecoder().decode(storedManifest);

      expect({
        pointerRequiresGate: Reflect.get(pointer, 'requiresGate'),
        parsedRequiresGate: Reflect.get(parsed, 'requiresGate'),
        pointerHasGates: Reflect.get(pointer, 'hasGates'),
        parsedHasGates: Reflect.get(parsed, 'hasGates'),
      }).toStrictEqual({
        pointerRequiresGate: gated ? true : undefined,
        parsedRequiresGate: gated ? true : undefined,
        pointerHasGates: gated ? true : undefined,
        parsedHasGates: gated ? true : undefined,
      });
      expect(JSON.stringify(parsed)).toBe(json);
      expect(manifestJson).toBe(subject.serialized);

      const rebuilt = edgePointerOf(
        { projectId: parsed.projectId, originHost: parsed.originHost },
        {
          fingerprint: { assetSetHash: 'a'.repeat(64), observedAt: GENERATED_AT },
          manifestId: subject.manifestId,
          policyId: parsed.policyId,
          app: parsed.app,
          requiresGate: gated,
          hasGates: gated ? true : undefined,
          cspNonce: false,
        },
        GENERATED_AT_MS,
      );

      expect(Reflect.get(rebuilt, 'requiresGate')).toBe(gated ? true : undefined);
      expect(Reflect.get(rebuilt, 'hasGates')).toBe(gated ? true : undefined);
      expect(edgePointerSchema.safeParse({ ...parsed, requiresGate: false }).success).toBe(false);
      expect(edgePointerSchema.safeParse({ ...parsed, hasGates: false }).success).toBe(false);
    },
  );
});

const publishInput = { policy: DEFAULT_DELIVERY_POLICY, now: () => GENERATED_AT_MS };

async function stagedWithViews() {
  const subject = await publication(true, true);
  const fields = await requestManifestFields(subject.manifest, subject.serialized, true);
  const document = fields.manifestViews?.document;
  if (document === undefined) throw new Error('missing document view');
  const staged = {
    ...fields,
    manifestId: subject.manifestId,
    serialized: subject.serialized,
    blobs: [],
  };
  return { subject, staged, document };
}

describe('publication of request-specific manifests', () => {
  it('leaves both stores free of nonce manifests when the policy is off', async () => {
    const subject = await publication(false, false, true);
    const fields = await requestManifestFields(subject.manifest, subject.serialized, true);
    const nonce = fields.manifestViews?.nonceDocument;
    assert(nonce !== undefined);
    const pointer = await publishDeployment(
      subject.target,
      { ...fields, manifestId: subject.manifestId, serialized: subject.serialized, blobs: [] },
      publishInput,
    );

    expect(pointer.manifestViews).toBeUndefined();
    await expect(subject.target.bucket.get(r2ManifestKey(nonce.id))).resolves.toBeUndefined();
    expect(subject.namespace.has(kvManifestKey(nonce.id))).toBe(false);
    expect(subject.namespace.has(kvBrotliManifestKey(nonce.id))).toBe(false);
  });

  it('skips the nonce raw and encoded writes when the compressed normal view wins', async () => {
    const serialized = 'ordinary'.repeat(100);
    const document = { id: await sha256Hex(new TextEncoder().encode(serialized)), serialized };
    const nonceText = JSON.stringify(Array.from({ length: 100 }, (_, index) => index));
    const nonceDocument = {
      id: await sha256Hex(new TextEncoder().encode(nonceText)),
      serialized: nonceText,
    };
    const values = new Map<string, Uint8Array>();
    const writeRaw = vi.fn<() => Promise<void>>();
    const pointer = await publishDocumentViews(
      storage(values),
      { canonical: serialized.repeat(2), objects: new Map(), views: { document, nonceDocument } },
      writeRaw,
    );

    expect(pointer).toStrictEqual({ document: document.id, documentEncoding: 'br' });
    expect(writeRaw).not.toHaveBeenCalled();
    expect(values.has(kvBrotliManifestKey(nonceDocument.id))).toBe(false);
  });

  it('changes only the document slot with the nonce policy and falls back if its verified copy is unavailable', async () => {
    const subject = await publication(false, false, true);
    const fields = await requestManifestFields(subject.manifest, subject.serialized, true);
    const nonce = fields.manifestViews?.nonceDocument;
    assert(nonce !== undefined);
    const staged = {
      ...fields,
      manifestId: subject.manifestId,
      serialized: subject.serialized,
      blobs: [],
    };
    const off = await publishDeployment(subject.target, staged, publishInput);
    const on = await publishDeployment(subject.target, staged, {
      ...publishInput,
      cspNonce: true,
      cspNonceMode: 'report-only',
    });

    expect(off.manifestViews).toBeUndefined();
    expect(on.manifestId).toBe(off.manifestId);
    expect(on.manifestViews).toStrictEqual({ document: nonce.id, documentEncoding: 'br' });
    expect(on.cspNonceMode).toBe('report-only');

    const get = subject.target.edgeState.get.bind(subject.target.edgeState);
    vi.spyOn(subject.target.edgeState, 'get').mockImplementation((key) =>
      key === kvManifestKey(nonce.id) ? Promise.resolve(undefined) : get(key),
    );
    const retry = await publishDeployment(subject.target, staged, {
      ...publishInput,
      cspNonce: true,
    });

    expect(retry.manifestViews).toBeUndefined();
    expect(retry.cspNonce).toBe(true);
  });

  it('selects the verified raw nonce view when its encoded sidecar is corrupt', async () => {
    const subject = await publication(false, false, true);
    const fields = await requestManifestFields(subject.manifest, subject.serialized, true);
    const nonce = fields.manifestViews?.nonceDocument;
    assert(nonce !== undefined);
    const { edgeState } = subject.target;
    const get = edgeState.get.bind(edgeState);
    vi.spyOn(edgeState, 'get').mockImplementation(async (key) => {
      const bytes = await get(key);
      return bytes !== undefined && key === kvBrotliManifestKey(nonce.id)
        ? new Uint8Array(bytes.byteLength)
        : bytes;
    });
    const pointer = await publishDeployment(
      subject.target,
      { ...fields, manifestId: subject.manifestId, serialized: subject.serialized, blobs: [] },
      { ...publishInput, cspNonce: true },
    );

    const raw = await get(kvManifestKey(nonce.id));

    expect(pointer.manifestViews).toStrictEqual({ document: nonce.id });
    expect(new TextDecoder().decode(raw)).toBe(nonce.serialized);
  });

  it('writes shared bytes once per store and keeps the canonical segment placement and gate markers', async () => {
    const { subject, staged, document } = await stagedWithViews();
    const kvWrites = vi.spyOn(subject.target.edgeState, 'put');
    const r2Writes = vi.spyOn(subject.target.bucket, 'put');
    const pointer = await publishDeployment(subject.target, staged, publishInput);
    const kv = kvManifestKey(document.id);
    const r2 = r2ManifestKey(document.id);

    expect(pointer.manifestViews).toStrictEqual({
      document: document.id,
      flight: document.id,
      documentEncoding: 'br',
    });
    expect(JSON.stringify(edgePointerSchema.parse(pointer))).toBe(JSON.stringify(pointer));
    expect(pointer).toMatchObject({
      manifestId: staged.manifestId,
      hasGates: true,
      requiresGate: true,
    });
    expect(kvWrites.mock.calls.filter(([key]) => key === kv)).toHaveLength(1);
    expect(r2Writes.mock.calls.filter(([key]) => key === r2)).toHaveLength(1);
    expect(new TextDecoder().decode(await subject.target.bucket.get(r2))).toBe(document.serialized);
    expect(new TextDecoder().decode(await subject.target.edgeState.get(kv))).toBe(
      document.serialized,
    );
    await expect(
      subject.target.edgeState.get(kvArtifactKey(subject.segmentId)),
    ).resolves.toStrictEqual(subject.segment);
  });

  it('stores the verified Brotli bytes for the admitted document', async () => {
    const { subject, staged, document } = await stagedWithViews();
    await publishDeployment(subject.target, staged, publishInput);
    const compressed = await subject.target.edgeState.get(kvBrotliManifestKey(document.id));
    assert(compressed !== undefined);

    expect(new TextDecoder().decode(decodeDocumentManifestBrotli(compressed))).toBe(
      document.serialized,
    );
  });

  it('refuses to advertise a valid digest under a different request kind', async () => {
    const { subject, staged, document } = await stagedWithViews();
    const altered = { ...staged, manifestViews: { ...staged.manifestViews, segment: document } };
    const writes = vi.spyOn(subject.target.bucket, 'put');

    await expect(publishDeployment(subject.target, altered, publishInput)).rejects.toMatchObject({
      code: 'bundle_invalid',
    });
    expect(writes).not.toHaveBeenCalled();
  });

  it('ignores an unverified nonce candidate and keeps the verified document', async () => {
    const { subject, staged, document } = await stagedWithViews();
    const nonceDocument = { id: staged.manifestId, serialized: staged.serialized };
    const pointer = await publishDeployment(
      subject.target,
      { ...staged, manifestViews: { ...staged.manifestViews, nonceDocument } },
      { ...publishInput, cspNonce: true },
    );

    expect(pointer.cspNonce).toBe(true);
    expect(pointer.manifestViews?.document).toBe(document.id);
    expect(pointer.manifestViews?.documentEncoding).toBe('br');
  });

  it.each(['write fails', 'read fails', 'missing', 'invalid'] as const)(
    'publishes verified raw views when the optional Brotli sidecar %s',
    async (fault) => {
      const { subject, staged, document } = await stagedWithViews();
      const key = kvBrotliManifestKey(document.id);
      const { edgeState } = subject.target;
      const get = edgeState.get.bind(edgeState);
      const put = edgeState.put.bind(edgeState);
      vi.spyOn(edgeState, 'put').mockImplementation((name, bytes) => {
        return name === key && fault === 'write fails'
          ? Promise.reject(new Error(fault))
          : put(name, bytes);
      });
      vi.spyOn(edgeState, 'get').mockImplementation((name) => {
        if (name !== key) return get(name);
        if (fault === 'read fails') return Promise.reject(new Error(fault));
        return Promise.resolve(fault === 'invalid' ? new Uint8Array([0]) : undefined);
      });

      const pointer = await publishDeployment(subject.target, staged, publishInput);

      expect(pointer.manifestViews).toStrictEqual({ document: document.id, flight: document.id });

      const raw = await get(kvManifestKey(document.id));

      expect(new TextDecoder().decode(raw)).toBe(document.serialized);
    },
  );

  it.each(['bucket', 'edgeState'] as const)(
    'verifies every projected object written to %s before returning a pointer',
    async (store) => {
      const { subject, staged, document } = await stagedWithViews();
      const key = store === 'bucket' ? r2ManifestKey(document.id) : kvManifestKey(document.id);
      const read = subject.target[store].get.bind(subject.target[store]);
      vi.spyOn(subject.target[store], 'get').mockImplementation((name) =>
        name === key ? Promise.resolve(new Uint8Array()) : read(name),
      );

      await expect(publishDeployment(subject.target, staged, publishInput)).rejects.toMatchObject({
        code: 'bundle_invalid',
      });
    },
  );
});
