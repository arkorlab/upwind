import { sha256Hex } from '@stayingupwind/core/artifact';
import {
  decodeGenerationPack,
  encodeGenerationPack,
  kvGenerationKey,
  policyFromBuild,
} from '@stayingupwind/core/cache';
import type { ProjectManifest } from '@stayingupwind/core/manifest';
import {
  FUNCTION_HEADER,
  INVALIDATED_REVISION_HEADER,
  INVALIDATED_TAGS_HEADER,
  MIDDLEWARE_DONE_HEADER,
  MISDIRECTED_STATUS,
  parseScopeRevision,
  PUBLISHED_ROUTES_HEADER,
  REGENERATE_HEADER,
  SCOPE_REVISION_HEADER,
  scopeRevisionValue,
  WINDOWED_REVISION_HEADER,
  WINDOWED_TAGS_HEADER,
} from '@stayingupwind/core/paas';
import {
  EDGE_DEBUG_HEADER,
  NEXT_RESUME_HEADER,
  VALIDATION_HEADER,
} from '@stayingupwind/core/request';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import {
  takeInvalidation,
  takeWindowedInvalidation,
  transferInvalidations,
} from '../src/cache/condemned.ts';
import { handlePassthrough } from '../src/handlers/passthrough.ts';
import { createEdgeMemory } from '../src/memory/caches.ts';
import type { EdgeMetric } from '../src/observability/metrics.ts';
import type { PolicyLookup } from '../src/preview/manifest.ts';
import type { Lookup } from '../src/preview/storage.ts';
import { passthroughReasonOf } from '../src/request-context.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { navigation, pprDocument, seedSite } from './helpers/site.ts';

const HIGH_SURROGATE_UNIT = 55_296;
const LONE_HIGH_SURROGATE = String.fromCodePoint(HIGH_SURROGATE_UNIT);

const POLICY: PolicyLookup = {
  kind: 'found',
  source: 'exact',
  policy: DEFAULT_DELIVERY_POLICY,
};

/** An already available manifest. */
function availableManifest(stored: Lookup<ProjectManifest>): Promise<Lookup<ProjectManifest>> {
  return Promise.resolve(stored);
}

/** A manifest the test will release only once its Action has answered. */
function pendingManifest(
  _stored: Lookup<ProjectManifest>,
  pending: Promise<Lookup<ProjectManifest>>,
): Promise<Lookup<ProjectManifest>> {
  return pending;
}

/** Finish a continuation after the first shell chunk has already reached its reader. */
async function remainingText(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  decoder = new TextDecoder(),
): Promise<string> {
  const part = await reader.read();
  if (part.done) return decoder.decode();
  return decoder.decode(part.value, { stream: true }) + (await remainingText(reader, decoder));
}

/** What a generation of the fixture's page says besides what `oldGeneration` gives it. */
interface GenerationOptions {
  readonly revision?: number;
  /** What an invalidation the authority rewrote the record for says of it. */
  readonly invalidation?: { readonly revision: number; readonly staleAt: number };
}

/**
 * A fresh tagged generation that an Action invalidates while its own manifest is still out — or, at
 * a later `revision` and saying it is stale (`invalidation`), the authority's rewrite of it for a
 * window.
 */
async function oldGeneration(scopeId: string, options: GenerationOptions = {}) {
  const html = new TextEncoder().encode('<html><body>old cached generation</body></html>');
  const timestamp = Date.now();
  const bytes = encodeGenerationPack(
    {
      schemaVersion: 1,
      scopeId,
      entryId: 'entry-race',
      generationId: 'gen_race_1',
      seq: 1,
      source: 'build',
      kind: 'app-page',
      route: '/',
      pathname: '/',
      cacheTimestamp: timestamp,
      producedAt: timestamp,
      policy: policyFromBuild({ initialRevalidate: 60, initialExpiration: 600 }),
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      tags: [{ kind: 'next-explicit', value: 'posts' }],
      htmlSha256: await sha256Hex(html),
      htmlLength: html.byteLength,
      postponedSha256: null,
      postponedLength: 0,
      artifacts: [],
      revision: options.revision ?? 1,
      ...(options.invalidation !== undefined && { invalidation: options.invalidation }),
    },
    html,
    undefined,
  );
  const decoded = decodeGenerationPack(bytes);
  if (decoded.kind !== 'ok') throw new Error('the fixture generation did not decode');
  return { bytes, pack: decoded.pack, readAt: timestamp };
}

/** What a route handler's answer says of a window it gave `posts`, recorded at revision 7. */
const WINDOWED_AT_SEVEN = { [WINDOWED_TAGS_HEADER]: 'posts', [WINDOWED_REVISION_HEADER]: '7' };

describe('passthrough before unused pointer reads', () => {
  it.each([
    { method: 'POST', action: true, reason: 'action' },
    { method: 'POST', action: false, reason: 'method' },
    { method: 'PUT', action: false, reason: 'method' },
    { method: 'DELETE', action: false, reason: 'method' },
    { method: 'OPTIONS', action: false, reason: 'method' },
  ])('dispatches $method (action=$action) while both reads are pending', async (example) => {
    const site = await seedSite({ document: pprDocument() });
    const manifest = Promise.withResolvers<Lookup<ProjectManifest>>();
    const policy = Promise.withResolvers<PolicyLookup>();
    const ctx = createExecutionContext();
    const asked: Request[] = [];
    const runtime = standaloneRuntime(env, {
      memory: createEdgeMemory(() => Date.now()),
      dispatchApp: (_script, request) => {
        asked.push(request);
        return Promise.resolve(
          new Response('saved', {
            headers: {
              'content-type': 'text/html',
              'content-security-policy': "default-src 'self'",
            },
          }),
        );
      },
    });
    const request = navigation('/api/items', {
      method: example.method,
      body: 'streamed payload',
      headers: {
        ...(example.action && { 'next-action': 'save-item' }),
        cookie: 'host_session=secret; theme=dark',
        'x-middleware-done': 'untrusted',
        [MIDDLEWARE_DONE_HEADER]: 'untrusted',
      },
    });
    const response = serveFromPointer(
      {
        request,
        url: new URL(request.url),
        env,
        ctx,
        runtime,
        host: {
          ...standaloneHost(env),
          credentials: { cookies: ['host_session'], headers: [] },
        },
        pointer: site.pointer,
        pointerMs: 0,
        privateDelivery: true,
        cspReportingPath: '/reports/csp',
      },
      { manifestLookup: manifest.promise, policyLookup: policy.promise },
    );
    try {
      // Dispatch starts synchronously; neither promise is released until the answer is checked.
      expect(asked).toHaveLength(1);
      expect({
        cookie: asked[0]?.headers.get('cookie'),
        middleware: asked[0]?.headers.get(MIDDLEWARE_DONE_HEADER),
        internal: asked[0]?.headers.get('x-middleware-done'),
      }).toStrictEqual({ cookie: 'theme=dark', middleware: null, internal: null });
      await expect(asked[0]?.text()).resolves.toBe('streamed payload');

      const answer = await response;

      await expect(answer.text()).resolves.toBe('saved');
      expect(answer.headers.get('x-arkor-edge')).toBe(`passthrough;reason=${example.reason}`);
      expect(answer.headers.get('cache-control')).toContain('no-store');
      expect(answer.headers.get('content-security-policy')).toContain('report-uri /reports/csp');
    } finally {
      manifest.resolve({ kind: 'found', value: site.manifest });
      policy.resolve(POLICY);
      await waitOnExecutionContext(ctx);
    }
  });

  it.each([
    { state: 'pending', read: pendingManifest, before: undefined, provisional: 7 },
    { state: 'available', read: availableManifest, before: 7, provisional: undefined },
  ])('keeps both response bounds with a $state manifest', async (example) => {
    const site = await seedSite({ document: pprDocument() });
    const manifest = Promise.withResolvers<Lookup<ProjectManifest>>();
    const policy = Promise.withResolvers<PolicyLookup>();
    const stored: Lookup<ProjectManifest> = {
      kind: 'found',
      value: {
        ...site.manifest,
        cache: { keySchemaVersion: 1, scopeId: 'scope-of-the-manifest' },
      },
    };
    const ctx = createExecutionContext();
    const runtime = standaloneRuntime(env, {
      memory: createEdgeMemory(() => Date.now()),
      dispatchApp: () => {
        return Promise.resolve(
          new Response('updated', {
            headers: {
              [INVALIDATED_TAGS_HEADER]: 'posts',
              [INVALIDATED_REVISION_HEADER]: '7',
              [PUBLISHED_ROUTES_HEADER]: '9:ent_111111111111111111111',
            },
          }),
        );
      },
    });
    const request = navigation('/', {
      method: 'POST',
      headers: { 'next-action': 'update-post' },
    });
    try {
      const response = await serveFromPointer(
        {
          request,
          url: new URL(request.url),
          env,
          ctx,
          runtime,
          host: standaloneHost(env),
          pointer: site.pointer,
          pointerMs: 0,
          privateDelivery: false,
          cspReportingPath: undefined,
        },
        {
          manifestLookup: example.read(stored, manifest.promise),
          policyLookup: policy.promise,
        },
      );

      await expect(response.text()).resolves.toBe('updated');
      expect(response.headers.has(INVALIDATED_TAGS_HEADER)).toBe(false);
      expect(response.headers.has(PUBLISHED_ROUTES_HEADER)).toBe(false);
      // A later request may finish its own manifest read first. The deployment's own scope
      // must already reject its older generations before this Action returns to its caller.
      expect(
        runtime.memory.invalidations.of(site.pointer.app!.deploymentId)?.tags.get('posts'),
      ).toBe(example.provisional);

      expect(runtime.memory.invalidations.of('scope-of-the-manifest')?.tags.get('posts')).toBe(
        example.before,
      );
    } finally {
      manifest.resolve(stored);
      policy.resolve(POLICY);
      await waitOnExecutionContext(ctx);
    }

    const { invalidations } = runtime.memory;
    expect(invalidations.of('scope-of-the-manifest')?.tags.get('posts')).toBe(7);
    const { publishedRoutes } = runtime.memory;
    const entryId = 'ent_111111111111111111111';
    expect([
      publishedRoutes.revisionOf('scope-of-the-manifest', entryId),
      publishedRoutes.revisionOf(site.pointer.app!.deploymentId, entryId),
    ]).toStrictEqual([9, undefined]);
    expect(invalidations.responseRevisionOf('scope-of-the-manifest')?.revision).toBe(7);
  });

  it.each([
    { state: 'pending', read: pendingManifest },
    { state: 'available', read: availableManifest },
  ])('tells the next RSC about an Action while its manifest was $state', async (example) => {
    const site = await seedSite({ document: pprDocument() });
    const scopeId = 'distinct-action-scope';
    const stored: Lookup<ProjectManifest> = {
      kind: 'found',
      value: {
        ...site.manifest,
        cache: { keySchemaVersion: 1, scopeId },
      },
    };
    const held = Promise.withResolvers<Lookup<ProjectManifest>>();
    const policy = Promise.withResolvers<PolicyLookup>();
    const actionCtx = createExecutionContext();
    const nextCtx = createExecutionContext();
    const asked: Request[] = [];
    const payloads: string[] = [];
    const forged = scopeRevisionValue({ revision: 999, invalidatedAt: Date.now() });
    let flightClosed = false;
    const stream = Promise.withResolvers<ReadableStreamDefaultController<Uint8Array>>();
    const flight = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('fresh Flight'));
        stream.resolve(controller);
      },
    });
    const runtime = standaloneRuntime(env, {
      memory: createEdgeMemory(() => Date.now()),
      dispatchApp: async (_script, request) => {
        asked.push(request);
        if (request.method === 'POST') {
          payloads.push(await request.text());
          return new Response('updated', {
            headers: { [INVALIDATED_TAGS_HEADER]: 'posts', [INVALIDATED_REVISION_HEADER]: '7' },
          });
        }
        return new Response(flight, { headers: { 'content-type': 'text/x-component' } });
      },
    });
    runtime.memory.scopes.set(scopeId, {
      revision: 0,
      invalidatedAt: null,
      checkedAt: Date.now(),
    });
    const common = {
      env,
      runtime,
      host: { ...standaloneHost(env), scopeSignals: undefined },
      pointer: site.pointer,
      pointerMs: 0,
      privateDelivery: false,
      cspReportingPath: undefined,
    };
    try {
      const action = navigation('/', {
        method: 'POST',
        headers: { 'next-action': 'update-post', [SCOPE_REVISION_HEADER]: forged },
        body: 'action payload',
      });
      const response = await serveFromPointer(
        { ...common, request: action, url: new URL(action.url), ctx: actionCtx },
        { manifestLookup: example.read(stored, held.promise), policyLookup: policy.promise },
      );
      const actionBody = await response.text();

      expect({
        body: actionBody,
        tags: response.headers.get(INVALIDATED_TAGS_HEADER),
        revision: response.headers.get(INVALIDATED_REVISION_HEADER),
        scope: response.headers.get(SCOPE_REVISION_HEADER),
      }).toStrictEqual({ body: 'updated', tags: null, revision: null, scope: null });

      expect(asked[0]?.headers.get(SCOPE_REVISION_HEADER)).not.toBe(forged);

      const next = navigation('/?foo=bar', {
        headers: { rsc: '1', [SCOPE_REVISION_HEADER]: forged },
      });
      const answer = await serveFromPointer(
        { ...common, request: next, url: new URL(next.url), ctx: nextCtx },
        { manifestLookup: availableManifest(stored), policyLookup: Promise.resolve(POLICY) },
      );

      expect({
        requests: asked.length,
        payloads,
        scopeView: runtime.memory.scopes.get(scopeId)?.revision,
        provisional: runtime.memory.invalidations.responseRevisionOf(
          site.pointer.app!.deploymentId,
        ),
      }).toStrictEqual({
        requests: 2,
        payloads: ['action payload'],
        scopeView: 0,
        provisional: undefined,
      });

      const receipt = runtime.memory.invalidations.responseRevisionOf(scopeId);

      expect(
        parseScopeRevision(asked[1]?.headers.get(SCOPE_REVISION_HEADER) ?? null),
      ).toStrictEqual({
        revision: 7,
        invalidatedAt: receipt?.observedAt,
      });

      const reader = answer.body!.getReader();

      await expect(reader.read()).resolves.toMatchObject({
        done: false,
        value: new TextEncoder().encode('fresh Flight'),
      });

      (await stream.promise).close();
      flightClosed = true;

      await expect(reader.read()).resolves.toMatchObject({ done: true });

      expect(answer.headers.has(SCOPE_REVISION_HEADER)).toBe(false);
    } finally {
      if (!flightClosed) (await stream.promise).close();
      held.resolve(stored);
      policy.resolve(POLICY);
      await Promise.all([waitOnExecutionContext(actionCtx), waitOnExecutionContext(nextCtx)]);
    }
  });

  it('forwards an acknowledged manifest scope while its PPR continuation streams', async () => {
    const document = pprDocument('Fresh tagged continuation');
    const site = await seedSite({ document });
    const scopeId = 'scope-of-the-resumed-page';
    const stored: Lookup<ProjectManifest> = {
      kind: 'found',
      value: { ...site.manifest, cache: { keySchemaVersion: 1, scopeId } },
    };
    const ready = Promise.withResolvers<ReadableStreamDefaultController<Uint8Array>>();
    const suffix = new ReadableStream<Uint8Array>({
      start(controller) {
        ready.resolve(controller);
      },
    });
    const asked: Request[] = [];
    const runtime = standaloneRuntime(env, {
      memory: createEdgeMemory(() => Date.now()),
      dispatchApp: (_script, request) => {
        asked.push(request);
        return Promise.resolve(
          new Response(suffix, { headers: { 'content-type': 'text/html; charset=utf-8' } }),
        );
      },
    });
    runtime.memory.scopes.set(scopeId, {
      revision: 0,
      invalidatedAt: null,
      checkedAt: Date.now(),
    });
    takeInvalidation(runtime.memory, scopeId, { value: 'posts', bound: '7' });
    const receipt = runtime.memory.invalidations.responseRevisionOf(scopeId);
    const forged = scopeRevisionValue({ revision: 999, invalidatedAt: Date.now() });
    const request = navigation('/', {
      headers: { 'accept-encoding': 'identity', [SCOPE_REVISION_HEADER]: forged },
    });
    const ctx = createExecutionContext();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let closed = false;
    try {
      const response = await serveFromPointer(
        {
          request,
          url: new URL(request.url),
          env,
          ctx,
          runtime,
          host: standaloneHost(env),
          pointer: site.pointer,
          pointerMs: 0,
          privateDelivery: false,
          cspReportingPath: undefined,
        },
        { manifestLookup: availableManifest(stored), policyLookup: Promise.resolve(POLICY) },
      );
      reader = response.body!.getReader();

      expect({
        requests: asked.length,
        scope: parseScopeRevision(asked[0]?.headers.get(SCOPE_REVISION_HEADER) ?? null),
        resume: asked[0]?.headers.get(NEXT_RESUME_HEADER),
        complete: runtime.memory.scopes.get(scopeId)?.revision,
        leaked: response.headers.has(SCOPE_REVISION_HEADER),
      }).toStrictEqual({
        requests: 1,
        scope: { revision: 7, invalidatedAt: receipt?.observedAt },
        resume: '1',
        complete: 0,
        leaked: false,
      });

      const first = await reader.read();

      expect({
        done: first.done,
        loading: new TextDecoder().decode(first.value).includes('Loading'),
      }).toStrictEqual({ done: false, loading: true });

      const controller = await ready.promise;
      controller.enqueue(document.suffix);
      controller.close();
      closed = true;

      await expect(remainingText(reader)).resolves.toContain('Fresh tagged continuation');
    } finally {
      if (!closed) (await ready.promise).close();
      await reader?.cancel();
      await waitOnExecutionContext(ctx);
    }
  });

  it('invalidates a distinct cache scope when the next GET resolves its manifest first', async () => {
    const site = await seedSite({ document: pprDocument() });
    const scopeId = 'actual-cold-manifest-race';
    const generation = await oldGeneration(scopeId);
    const recordKey = kvGenerationKey(scopeId, 'entry-race');
    await env.CACHE_STATE.put(recordKey, generation.bytes);
    const held = Promise.withResolvers<Lookup<ProjectManifest>>();
    const policy = Promise.withResolvers<PolicyLookup>();
    const stored: Lookup<ProjectManifest> = {
      kind: 'found',
      value: {
        ...site.manifest,
        cache: { keySchemaVersion: 1, scopeId },
        routes: {
          '/': {
            ...site.manifest.routes['/']!,
            cache: { entryId: 'entry-race', kind: 'app-page', delivery: 'complete' },
          },
        },
      },
    };
    const runtime = standaloneRuntime(env, {
      memory: createEdgeMemory(() => Date.now()),
      dispatchApp: (_script, request) => {
        return Promise.resolve(
          new Response(request.headers.has('next-action') ? 'updated' : 'fresh generated page', {
            headers: { [INVALIDATED_TAGS_HEADER]: 'posts', [INVALIDATED_REVISION_HEADER]: '7' },
          }),
        );
      },
    });
    runtime.memory.generations.set(
      recordKey,
      {
        pack: generation.pack,
        bytes: generation.bytes.byteLength,
        readAt: generation.readAt,
      },
      generation.bytes.byteLength,
    );
    const actionCtx = createExecutionContext();
    const nextCtx = createExecutionContext();
    const common = {
      env,
      runtime,
      host: standaloneHost(env),
      pointer: { ...site.pointer, cacheApi: false as const },
      pointerMs: 0,
      privateDelivery: false,
      cspReportingPath: undefined,
    };
    const action = navigation('/', { method: 'POST', headers: { 'next-action': 'update-post' } });
    try {
      const answer = await serveFromPointer(
        {
          ...common,
          request: action,
          url: new URL(action.url),
          ctx: actionCtx,
        },
        { manifestLookup: held.promise, policyLookup: policy.promise },
      );

      await expect(answer.text()).resolves.toBe('updated');

      const next = navigation('/');
      const response = await serveFromPointer(
        {
          ...common,
          request: next,
          url: new URL(next.url),
          ctx: nextCtx,
        },
        { manifestLookup: Promise.resolve(stored), policyLookup: Promise.resolve(POLICY) },
      );

      await expect(response.text()).resolves.toBe('fresh generated page');
      expect(response.headers.get('x-arkor-edge')).toContain('reason=regenerate');
      expect(runtime.memory.generations.get(recordKey)).toBeUndefined();
      expect(runtime.memory.invalidations.of(scopeId)?.tags.get('posts')).toBe(7);
    } finally {
      held.resolve(stored);
      policy.resolve(POLICY);
      await Promise.all([waitOnExecutionContext(actionCtx), waitOnExecutionContext(nextCtx)]);
    }
  });

  /**
   * `revalidateTag('posts', 'max')` in a route handler: the tag is stale, not expired. Its answer
   * says so under headers of its own, which an edge keeps as a window — never as the at-once
   * invalidation that would have the page rendered in the foreground.
   */
  it.each([
    { state: 'pending', read: pendingManifest, before: undefined, provisional: 7 },
    { state: 'available', read: availableManifest, before: 7, provisional: undefined },
  ])('keeps a route handler’s window when the manifest is $state', async (example) => {
    const site = await seedSite({ document: pprDocument() });
    const manifest = Promise.withResolvers<Lookup<ProjectManifest>>();
    const policy = Promise.withResolvers<PolicyLookup>();
    const scopeId = `windowed-scope-of-the-${example.state}-manifest`;
    const stored: Lookup<ProjectManifest> = {
      kind: 'found',
      value: { ...site.manifest, cache: { keySchemaVersion: 1, scopeId } },
    };
    const ctx = createExecutionContext();
    const runtime = standaloneRuntime(env, {
      memory: createEdgeMemory(() => Date.now()),
      dispatchApp: () =>
        Promise.resolve(new Response('revalidated', { headers: WINDOWED_AT_SEVEN })),
    });
    const request = navigation('/api/revalidate', { method: 'POST' });
    try {
      const response = await serveFromPointer(
        {
          request,
          url: new URL(request.url),
          env,
          ctx,
          runtime,
          host: standaloneHost(env),
          pointer: site.pointer,
          pointerMs: 0,
          privateDelivery: false,
          cspReportingPath: undefined,
        },
        {
          manifestLookup: example.read(stored, manifest.promise),
          policyLookup: policy.promise,
        },
      );

      await expect(response.text()).resolves.toBe('revalidated');
      // The edge's protocol, for no visitor to read.
      expect({
        tags: response.headers.has(WINDOWED_TAGS_HEADER),
        revision: response.headers.has(WINDOWED_REVISION_HEADER),
      }).toStrictEqual({ tags: false, revision: false });
      expect(
        runtime.memory.invalidations.of(site.pointer.app!.deploymentId)?.stale.get('posts'),
      ).toBe(example.provisional);
      expect(runtime.memory.invalidations.of(scopeId)?.stale.get('posts')).toBe(example.before);
    } finally {
      manifest.resolve(stored);
      policy.resolve(POLICY);
      await waitOnExecutionContext(ctx);
    }

    // A window, in the scope the manifest names: stale before revision 7, and nothing condemned.
    expect(runtime.memory.invalidations.of(scopeId)).toStrictEqual({
      tags: new Map(),
      every: undefined,
      stale: new Map([['posts', 7]]),
    });
  });

  /**
   * The isolate held the page's record as the fresh one it read. Told nothing of the window, it
   * served that record on, asking for no regeneration, until it heard from the authority — a couple
   * of seconds later where nothing purges its copies — and only the request after that began the
   * regeneration. Told on the answer, it lets go of the record at once, and the very next request
   * reads it again: here KV has the authority's rewrite of it already, which says it is stale.
   */
  it('serves the next GET stale and has it regenerated behind, once a window let the held record go', async () => {
    const site = await seedSite({ document: pprDocument() });
    const scopeId = 'windowed-and-rewritten';
    const held = await oldGeneration(scopeId);
    const rewritten = await oldGeneration(scopeId, {
      revision: 7,
      invalidation: { revision: 7, staleAt: Date.now() - 1 },
    });
    const recordKey = kvGenerationKey(scopeId, 'entry-race');
    await env.CACHE_STATE.put(recordKey, rewritten.bytes);
    const stored: Lookup<ProjectManifest> = {
      kind: 'found',
      value: {
        ...site.manifest,
        cache: { keySchemaVersion: 1, scopeId },
        routes: {
          '/': {
            ...site.manifest.routes['/']!,
            cache: { entryId: 'entry-race', kind: 'app-page', delivery: 'complete' },
          },
        },
      },
    };
    const asked: Request[] = [];
    const runtime = standaloneRuntime(env, {
      memory: createEdgeMemory(() => Date.now()),
      dispatchApp: (_script, request) => {
        asked.push(request);
        return Promise.resolve(
          request.method === 'POST'
            ? new Response('revalidated', { headers: WINDOWED_AT_SEVEN })
            : new Response(null, { status: 202 }),
        );
      },
    });
    runtime.memory.generations.set(
      recordKey,
      { pack: held.pack, bytes: held.bytes.byteLength, readAt: held.readAt },
      held.bytes.byteLength,
    );
    const handlerCtx = createExecutionContext();
    const nextCtx = createExecutionContext();
    const common = {
      env,
      runtime,
      host: standaloneHost(env),
      pointer: { ...site.pointer, cacheApi: false as const },
      pointerMs: 0,
      privateDelivery: false,
      cspReportingPath: undefined,
    };
    const lookups = {
      manifestLookup: Promise.resolve(stored),
      policyLookup: Promise.resolve(POLICY),
    };
    try {
      const revalidate = navigation('/api/revalidate', { method: 'POST' });
      const answer = await serveFromPointer(
        { ...common, request: revalidate, url: new URL(revalidate.url), ctx: handlerCtx },
        lookups,
      );

      await expect(answer.text()).resolves.toBe('revalidated');
      // Let go of as the answer passed, and not once the authority was asked what moved.
      expect(runtime.memory.generations.get(recordKey)).toBeUndefined();

      const next = navigation('/');
      const response = await serveFromPointer(
        { ...common, request: next, url: new URL(next.url), ctx: nextCtx },
        lookups,
      );

      await expect(response.text()).resolves.toBe(
        '<html><body>old cached generation</body></html>',
      );

      await waitOnExecutionContext(nextCtx);

      // The page the visitor had, from the record: no render stood between them and it.
      expect(response.headers.get('x-arkor-edge')).not.toContain('passthrough');
      expect(runtime.memory.generations.get(recordKey)?.pack.header.revision).toBe(7);
      // And its regeneration asked for behind the answer, as for any record served stale.
      expect(asked.map((request) => request.headers.get(REGENERATE_HEADER))).toStrictEqual([
        null,
        'detached',
      ]);
      expect(runtime.memory.invalidations.of(scopeId)?.tags.size).toBe(0);
    } finally {
      await Promise.all([waitOnExecutionContext(handlerCtx), waitOnExecutionContext(nextCtx)]);
    }
  });

  /**
   * KV can go on answering with the record from before the window for half a minute and more. The
   * window the isolate kept reaches it: it is neither served as fresh nor held again, and the
   * request goes to the Function, which serves the page stale and regenerates it — not as a
   * regeneration in the foreground, which is what an at-once invalidation would have asked for.
   */
  it('hands the next GET to the Function where KV still answers with the record from before a window', async () => {
    const site = await seedSite({ document: pprDocument() });
    const scopeId = 'windowed-before-kv-settles';
    const held = await oldGeneration(scopeId);
    const recordKey = kvGenerationKey(scopeId, 'entry-race');
    await env.CACHE_STATE.put(recordKey, held.bytes);
    const stored: Lookup<ProjectManifest> = {
      kind: 'found',
      value: {
        ...site.manifest,
        cache: { keySchemaVersion: 1, scopeId },
        routes: {
          '/': {
            ...site.manifest.routes['/']!,
            cache: { entryId: 'entry-race', kind: 'app-page', delivery: 'complete' },
          },
        },
      },
    };
    const asked: Request[] = [];
    const runtime = standaloneRuntime(env, {
      memory: createEdgeMemory(() => Date.now()),
      dispatchApp: (_script, request) => {
        asked.push(request);
        return Promise.resolve(
          request.method === 'POST'
            ? new Response('revalidated', { headers: WINDOWED_AT_SEVEN })
            : new Response('the page, stale, from the Function'),
        );
      },
    });
    runtime.memory.generations.set(
      recordKey,
      { pack: held.pack, bytes: held.bytes.byteLength, readAt: held.readAt },
      held.bytes.byteLength,
    );
    const handlerCtx = createExecutionContext();
    const nextCtx = createExecutionContext();
    const common = {
      env,
      runtime,
      host: standaloneHost(env),
      pointer: { ...site.pointer, cacheApi: false as const },
      pointerMs: 0,
      privateDelivery: false,
      cspReportingPath: undefined,
    };
    const lookups = {
      manifestLookup: Promise.resolve(stored),
      policyLookup: Promise.resolve(POLICY),
    };
    try {
      const revalidate = navigation('/api/revalidate', { method: 'POST' });
      const answer = await serveFromPointer(
        { ...common, request: revalidate, url: new URL(revalidate.url), ctx: handlerCtx },
        lookups,
      );

      await expect(answer.text()).resolves.toBe('revalidated');

      const next = navigation('/');
      const response = await serveFromPointer(
        { ...common, request: next, url: new URL(next.url), ctx: nextCtx },
        lookups,
      );

      await expect(response.text()).resolves.toBe('the page, stale, from the Function');
      expect(response.headers.get('x-arkor-edge')).toBe('passthrough;reason=invalidated');
      // The Function was asked for the page as it is, not for a regeneration of it in the foreground.
      expect(asked.map((request) => request.headers.get(REGENERATE_HEADER))).toStrictEqual([
        null,
        null,
      ]);
      expect(runtime.memory.generations.get(recordKey)).toBeUndefined();
      expect(runtime.memory.invalidations.of(scopeId)).toStrictEqual({
        tags: new Map(),
        every: undefined,
        stale: new Map([['posts', 7]]),
      });
    } finally {
      await Promise.all([waitOnExecutionContext(handlerCtx), waitOnExecutionContext(nextCtx)]);
    }
  });

  it('drops held records on a transfer of a legacy revisionless notification', async () => {
    const memory = createEdgeMemory(() => Date.now());
    const generation = await oldGeneration('actual-legacy-scope');
    const key = kvGenerationKey('actual-legacy-scope', 'entry-race');
    memory.generations.set(
      key,
      {
        pack: generation.pack,
        bytes: generation.bytes.byteLength,
        readAt: generation.readAt,
      },
      generation.bytes.byteLength,
    );

    takeInvalidation(memory, 'deployment', { value: 'posts', bound: null });
    transferInvalidations(memory, 'deployment', 'actual-legacy-scope');

    expect(memory.generations.get(key)).toBeUndefined();
    expect(memory.invalidations.absencesHeldFrom('actual-legacy-scope')).toBeGreaterThan(
      generation.readAt,
    );
    expect(memory.invalidations.of('deployment')).toBeUndefined();
  });

  it.each([
    ['names no revision', { value: 'posts', bound: null }],
    ['names every tag', { value: '*', bound: '9' }],
    ['cannot be read', { value: '%E0%A4%A', bound: '9' }],
  ])(
    'drops held records on a transfer of a window whose response %s, and condemns nothing',
    async (_name, invalidated) => {
      const memory = createEdgeMemory(() => Date.now());
      const generation = await oldGeneration('actual-windowed-scope');
      const key = kvGenerationKey('actual-windowed-scope', 'entry-race');
      memory.generations.set(
        key,
        {
          pack: generation.pack,
          bytes: generation.bytes.byteLength,
          readAt: generation.readAt,
        },
        generation.bytes.byteLength,
      );

      takeWindowedInvalidation(memory, 'deployment', invalidated);
      transferInvalidations(memory, 'deployment', 'actual-windowed-scope');

      expect(memory.generations.get(key)).toBeUndefined();
      expect(memory.invalidations.of('actual-windowed-scope')).toStrictEqual({
        tags: new Map(),
        every: undefined,
        stale: new Map(),
      });
    },
  );

  it.each(['range', 'service-worker'])('dispatches a %s GET without the policy', async (header) => {
    const site = await seedSite({ document: pprDocument() });
    const policy = Promise.withResolvers<PolicyLookup>();
    const ctx = createExecutionContext();
    const asked: string[] = [];
    const runtime = standaloneRuntime(env, {
      memory: createEdgeMemory(() => Date.now()),
      dispatchApp: (script) => {
        asked.push(script);
        return Promise.resolve(new Response('from the Function'));
      },
    });
    const request = navigation('/', { headers: { [header]: '1' } });
    const response = serveFromPointer(
      {
        request,
        url: new URL(request.url),
        env,
        ctx,
        runtime,
        host: standaloneHost(env),
        pointer: site.pointer,
        pointerMs: 0,
        privateDelivery: false,
        cspReportingPath: undefined,
      },
      {
        manifestLookup: Promise.resolve({ kind: 'found', value: site.manifest }),
        policyLookup: policy.promise,
      },
    );
    try {
      // Let the ready manifest's continuation run, while leaving the policy unresolved.
      await Promise.resolve();

      expect(asked).toHaveLength(1);

      const answer = await response;

      await expect(answer.text()).resolves.toBe('from the Function');
      expect(answer.headers.get('x-arkor-edge')).toBe(`passthrough;reason=${header}`);
    } finally {
      policy.resolve(POLICY);
      await waitOnExecutionContext(ctx);
    }
  });

  it('waits for split routing tables but dispatches without the policy', async () => {
    const site = await seedSite({ document: pprDocument() });
    const app = { ...site.pointer.app!, functions: { 'app-2': 'site-app-2' } };
    const manifest = Promise.withResolvers<Lookup<ProjectManifest>>();
    const policy = Promise.withResolvers<PolicyLookup>();
    const ctx = createExecutionContext();
    const asked: string[] = [];
    const runtime = standaloneRuntime(env, {
      memory: createEdgeMemory(() => Date.now()),
      dispatchApp: (script) => {
        asked.push(script);
        return Promise.resolve(new Response('saved by split Function'));
      },
    });
    const request = navigation('/api/items', { method: 'POST' });
    const response = serveFromPointer(
      {
        request,
        url: new URL(request.url),
        env,
        ctx,
        runtime,
        host: standaloneHost(env),
        pointer: { ...site.pointer, app },
        pointerMs: 0,
        privateDelivery: false,
        cspReportingPath: undefined,
      },
      { manifestLookup: manifest.promise, policyLookup: policy.promise },
    );
    try {
      expect(asked).toHaveLength(0);

      manifest.resolve({
        kind: 'found',
        value: {
          ...site.manifest,
          app,
          exactPathnames: { '/api/items': true },
          exactFunctions: { '/api/items': 'app-2' },
        },
      });
      const answer = await response;

      await expect(answer.text()).resolves.toBe('saved by split Function');
      expect(asked).toStrictEqual(['site-app-2']);
    } finally {
      policy.resolve(POLICY);
      await waitOnExecutionContext(ctx);
    }
  });

  it.each(['GET', 'HEAD'])(
    'forwards a plain %s once without changing the visitor request or losing cancellation',
    async (method) => {
      const controller = new AbortController();
      const visitor = new Request('https://site.example/daily/new?view=text', {
        method,
        headers: {
          cookie: 'selection=blue',
          [VALIDATION_HEADER]: 'client',
          [SCOPE_REVISION_HEADER]: 'client',
        },
        signal: controller.signal,
      });
      const sent: Request[] = [];
      const runtime = standaloneRuntime(env, {
        memory: createEdgeMemory(() => Date.now()),
        dispatchApp: (_script, request) => {
          sent.push(request);
          return Promise.resolve(new Response(null));
        },
      });
      takeInvalidation(runtime.memory, 'deployment', { value: 'daily', bound: '7' });
      const response = await handlePassthrough({
        request: visitor,
        forwarding: { previewDomain: 'example', previewHost: 'site.example', clientIp: undefined },
        app: { scriptName: 'site', deploymentId: 'deployment' },
        runtime,
        host: standaloneHost(env),
        reason: 'route-not-proved',
      });
      expect(response.status).toBe(200);
      expect(sent).toHaveLength(1);
      const forwarded = sent[0]!;
      expect(forwarded).not.toBe(visitor);
      expect({ method: forwarded.method, url: forwarded.url }).toStrictEqual({
        method,
        url: visitor.url,
      });
      expect({
        cookie: forwarded.headers.get('cookie'),
        validation: forwarded.headers.get(VALIDATION_HEADER),
        scope: parseScopeRevision(forwarded.headers.get(SCOPE_REVISION_HEADER))?.revision,
      }).toStrictEqual({ cookie: 'selection=blue', validation: null, scope: 7 });
      expect(visitor.headers.get(VALIDATION_HEADER)).toBe('client');
      expect(visitor.headers.get(SCOPE_REVISION_HEADER)).toBe('client');
      controller.abort();
      expect(forwarded.signal.aborted).toBe(true);
    },
  );

  it.each([true, false])(
    'preserves the rewritten GET with published placement=%s',
    async (hint) => {
      const site = await seedSite({ document: pprDocument() });
      const app = { ...site.pointer.app!, functions: { 'app-2': 'site-app-2' } };
      const url = 'https://site.example/export/widget.txt?view=plain';
      const calls: string[] = [];
      const response = await handlePassthrough({
        request: new Request(url, { headers: { cookie: 'selection=blue' } }),
        forwarding: { previewDomain: 'example', previewHost: 'site.example', clientIp: undefined },
        app,
        manifest: {
          ...site.manifest,
          app,
          reservedRoutes: [
            {
              sourceRegex: String.raw`^/export/(.+)\.txt$`,
              ...(hint && { dispatchDestination: '/catalog/$1' }),
            },
          ],
          dynamicRoutes: [{ sourceRegex: '^/catalog/[^/]+$', function: 'app-2' }],
        },
        host: standaloneHost(env),
        runtime: standaloneRuntime(env, {
          dispatchApp: (script, request) => {
            calls.push(script);
            if (script !== 'site-app-2') {
              return Promise.resolve(
                new Response(null, {
                  status: MISDIRECTED_STATUS,
                  headers: { [FUNCTION_HEADER]: 'app-2' },
                }),
              );
            }
            const received = new URL(request.url);
            return Promise.resolve(
              Response.json([received.pathname, received.search, request.headers.get('cookie')], {
                headers: { 'x-application': 'catalog' },
              }),
            );
          },
        }),
        reason: 'route-not-proved',
      });

      expect(calls).toStrictEqual(hint ? ['site-app-2'] : [app.scriptName, 'site-app-2']);
      expect(response.status).toBe(200);
      expect(response.headers.get('x-application')).toBe('catalog');
      await expect(response.json()).resolves.toStrictEqual([
        '/export/widget.txt',
        '?view=plain',
        'selection=blue',
      ]);
    },
  );
});

describe.each(['passthrough', 'disabled'] as const)('opaque reasons in %s pointers', (mode) => {
  it.each([
    { reason: 'ordinary-reason', encoded: 'ordinary-reason' },
    { reason: '理由\r\n', encoded: '%E7%90%86%E7%94%B1%5Cr%5Cn' },
    { reason: `semi;percent%${LONE_HIGH_SURROGATE}`, encoded: 'semi%3Bpercent%25%5Cud800' },
  ])('answers with the diagnostic field $encoded', async (example) => {
    const site = await seedSite({ document: pprDocument() });
    const ctx = createExecutionContext();
    const request = navigation('/');
    const runtime = standaloneRuntime(env, {
      memory: createEdgeMemory(() => Date.now()),
      dispatchApp: () => Promise.resolve(new Response('from the Function')),
    });
    try {
      const response = await serveFromPointer(
        {
          request,
          url: new URL(request.url),
          env,
          ctx,
          runtime,
          host: standaloneHost(env),
          pointer: { ...site.pointer, mode, reason: example.reason },
          pointerMs: 0,
          privateDelivery: false,
          cspReportingPath: undefined,
        },
        {
          manifestLookup: Promise.resolve({ kind: 'found', value: site.manifest }),
          policyLookup: Promise.resolve(POLICY),
        },
      );

      expect(response.status).toBe(200);
      expect(response.headers.get(EDGE_DEBUG_HEADER)).toBe(`passthrough;reason=${example.encoded}`);
      expect(passthroughReasonOf(response)).toBe(example.reason);
      await expect(response.text()).resolves.toBe('from the Function');
    } finally {
      await waitOnExecutionContext(ctx);
    }
  });
});

describe('the dispatches a passthrough records', () => {
  it.each([
    { kind: 'missing-app', sent: 0, status: 502, fn: undefined },
    { kind: 'missing-dispatch', sent: 0, status: 502, fn: undefined },
    { kind: 'answered', sent: 1, status: 200, fn: undefined },
    { kind: 'failed', sent: 1, status: 502, fn: undefined },
    { kind: 'redispatched', sent: 2, status: 200, fn: 'app-2' },
    { kind: 'redispatch-failed', sent: 2, status: 502, fn: 'app-2' },
    { kind: 'misrouted', sent: 1, status: 502, fn: 'app' },
    { kind: 'replaced', sent: 1, status: 200, fn: undefined },
  ])('counts only requests sent when $kind', async (example) => {
    const points: EdgeMetric[] = [];
    const calls: string[] = [];
    const base = standaloneRuntime(env, { memory: createEdgeMemory(() => Date.now()) });
    const host = standaloneHost(env);
    const split = example.kind.startsWith('redispatch') || example.kind === 'misrouted';
    const app = { deploymentId: 'dpl_counted', scriptName: 'counted-app' };
    const response = await handlePassthrough({
      request: new Request('https://customer.example.test/api/items'),
      forwarding: {
        previewDomain: 'example.test',
        previewHost: 'customer.example.test',
        clientIp: undefined,
      },
      app:
        example.kind === 'missing-app'
          ? undefined
          : { ...app, ...(split && { functions: { 'app-2': 'counted-app-2' } }) },
      runtime: {
        ...base,
        dispatchApp:
          example.kind === 'missing-dispatch'
            ? undefined
            : (script) => {
                calls.push(script);
                if (split && script === app.scriptName) {
                  return Promise.resolve(
                    new Response(null, {
                      status: MISDIRECTED_STATUS,
                      headers: {
                        [FUNCTION_HEADER]: example.kind === 'misrouted' ? 'absent' : 'app-2',
                      },
                    }),
                  );
                }
                return example.kind.endsWith('failed') || example.kind === 'replaced'
                  ? Promise.reject(new Error('the dispatched Function could not answer'))
                  : Promise.resolve(new Response('answered'));
              },
      },
      host: {
        ...host,
        functionGone: () => example.kind === 'replaced',
        observer: {
          ...host.observer,
          metric: (point) => {
            points.push(point);
          },
        },
      },
      whenGone: () => {
        return Promise.resolve(
          new Response('replacement', {
            headers: { [EDGE_DEBUG_HEADER]: 'passthrough;reason=bot' },
          }),
        );
      },
      reason: 'route-not-proved',
      metrics: {
        projectId: 'project-counted',
        manifestId: 'manifest-counted',
        policyId: 'policy-counted',
        pathname: '/api/items',
        colo: '',
        storageReads: 3,
        resumeDispatches: 2,
        assetDispatches: 1,
      },
    });

    expect(response.status).toBe(example.status);
    expect(passthroughReasonOf(response)).toBe(
      example.kind === 'answered' || example.kind === 'redispatched'
        ? 'route-not-proved'
        : undefined,
    );
    expect(calls).toHaveLength(example.sent);
    expect(points).toHaveLength(1);
    expect(points[0]?.subrequests).toBe(6 + example.sent);
    expect(points[0]?.fn).toBe(example.fn);
    expect(points[0]?.redispatch).toBe(example.sent === 2 ? 1 : 0);

    await response.body?.cancel();
  });
});
