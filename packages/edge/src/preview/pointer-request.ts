import type { ProjectManifest } from '@stayingupwind/core/manifest';
import {
  classifyRequest,
  isWebSocketUpgrade,
  NEXT_ACTION_HEADER,
  NEXT_ROUTER_SEGMENT_PREFETCH_HEADER,
  type RequestClass,
  ROUTER_PROTOCOL_HEADERS,
  RSC_CACHE_BUSTING_QUERY,
  RSC_HEADER,
  VALIDATION_HEADER,
} from '@stayingupwind/core/request';
import type { HostCredentials } from '@stayingupwind/host/credentials';
import type { EdgePointer } from '@stayingupwind/host/delivery';

import type { EdgeBindings } from '../bindings.ts';
import { discardUnclaimedRecord } from '../cache/document-record-prefetch.ts';
import { classificationReadsCredentials } from '../classification-credentials.ts';
import type { EdgeHost } from '../edge-host.ts';
import type { EdgeRuntime } from '../edge-runtime.ts';
import { observeTerminal } from '../handlers/observer.ts';
import { serviceUnavailableResponse } from '../handlers/responses.ts';
import { withoutCredentials } from '../handlers/routing-headers.ts';
import { coloOf, type IncomingRequest } from '../request-context.ts';
import type { RoutingInput } from '../route.ts';
import type { StaticFileContext } from '../strategies/context.ts';
import {
  getManifest,
  getPolicyForPointer,
  type ManifestCopy,
  type PolicyLookup,
  type RequestManifestView,
} from './manifest.ts';
import { pointerView, usableManifest } from './pointer.ts';
import { manifestStateFromPointer, policyFromPointer, type PreviewState } from './state.ts';
import { heldBehind, type Lookup, MISSING } from './storage.ts';

/** Routing that can answer before the lookups its response does not need. */
export interface DeferredRoutingInput extends Omit<RoutingInput, 'state'> {
  readonly state: Omit<PreviewState, 'policy'> & { readonly policy: StaticFileContext['policy'] };
  readonly policyReady: () => Promise<RoutingInput>;
  /** The remaining read, for an invalidation of a host's scope other than its deployment id. */
  readonly manifestReady?: Promise<ProjectManifest | undefined>;
}

export type ManifestRoutingInput = RoutingInput | DeferredRoutingInput;

/** The policy and the manifest a pointer names, read side by side (`startReads`). */
export interface PointerReads {
  readonly policyLookup: Promise<PolicyLookup>;
  readonly manifestLookup: Promise<Lookup<ProjectManifest>>;
}

/** A router request or Pages data URL keeps its ordinary representation selection. */
function mayRequestFile(url: URL, headers: Headers, classified: RequestClass): boolean {
  return (
    (classified.kind === 'immutable-asset-candidate' ||
      (classified.kind === 'passthrough' &&
        (classified.reason === 'sec-fetch-dest' ||
          (classified.reason === 'next-internal' && url.pathname.startsWith('/_next/static/'))))) &&
    !url.pathname.includes('/_next/data/') &&
    !url.searchParams.has(RSC_CACHE_BUSTING_QUERY) &&
    ROUTER_PROTOCOL_HEADERS.every((name) => !headers.has(name))
  );
}

/** A malformed marker or one stripped as a host credential needs canonical routing. */
function ambiguousMarkers(
  headers: Headers,
  raw: Headers,
  rsc: string | null,
  segment: string | null,
): boolean {
  return (
    segment === '' ||
    (rsc !== null && rsc !== '1') ||
    (headers !== raw &&
      (rsc !== raw.get(RSC_HEADER) || segment !== raw.get(NEXT_ROUTER_SEGMENT_PREFETCH_HEADER)))
  );
}

/** Classify only the wire representation. The loaded manifest still decides routing and admission. */
export function requestManifestView(
  request: Pick<Request, 'method' | 'headers'>,
  url: URL,
  pointer: EdgePointer,
  credentials: HostCredentials,
): RequestManifestView | undefined {
  if (
    pointer.mode !== 'edge' ||
    pointer.app === undefined ||
    request.method !== 'GET' ||
    request.headers.has(VALIDATION_HEADER) ||
    isWebSocketUpgrade(request)
  )
    return;
  const headers = classificationReadsCredentials(credentials, false)
    ? withoutCredentials(request.headers, credentials)
    : request.headers;
  if (headers.has(NEXT_ACTION_HEADER)) return;
  const rsc = headers.get(RSC_HEADER);
  const segment = headers.get(NEXT_ROUTER_SEGMENT_PREFETCH_HEADER);
  if (ambiguousMarkers(headers, request.headers, rsc, segment)) return;
  const classified = classifyRequest({
    method: request.method,
    headers,
    url,
    manifest: undefined,
    deployment: pointer.deployment,
  });
  if (mayRequestFile(url, request.headers, classified)) return 'static';
  if (rsc === '1' && segment === null && classified.kind === 'rsc') return 'flight';
  if (classified.kind !== 'passthrough' || classified.reason !== 'no-manifest') return;
  return rsc === '1' ? 'segment' : 'document';
}

/** The policy and the manifest the pointer names, read together; neither rejects. */
export function startReads(input: {
  readonly env: EdgeBindings;
  readonly ctx: ExecutionContext;
  readonly runtime: EdgeRuntime;
  readonly pointer: EdgePointer;
  readonly request?: IncomingRequest;
  readonly url?: URL;
  readonly host?: Pick<EdgeHost, 'credentials'>;
  readonly manifestCopy?: ManifestCopy | undefined;
}): PointerReads {
  const { env, ctx, runtime, pointer, request, url, host } = input;
  const views = pointer.manifestViews;
  const kind =
    views === undefined || request === undefined || url === undefined || host === undefined
      ? undefined
      : requestManifestView(request, url, pointer, host.credentials);
  return {
    policyLookup: getPolicyForPointer(env, runtime, pointer, heldBehind(ctx)),
    manifestLookup:
      pointer.manifestId === undefined
        ? Promise.resolve(MISSING)
        : getManifest(env, runtime, pointer.manifestId, {
            namedSince: pointer.updatedAt,
            keep: heldBehind(ctx),
            manifestCopy:
              kind === 'document' || views === undefined ? input.manifestCopy : undefined,
            view: pointerView(pointer, kind),
            fileRequest: kind === 'static' ? url : undefined,
          }),
  };
}

/** A request the host has read the pointer for and let through, with what it decided of it. */
export interface PointerRequest {
  readonly request: IncomingRequest;
  readonly url: URL;
  readonly env: EdgeBindings;
  readonly ctx: ExecutionContext;
  readonly runtime: EdgeRuntime;
  readonly host: EdgeHost;
  readonly pointer: EdgePointer;
  /** Optional local copy for the deployment the host has admitted this request to. */
  readonly manifestCopy?: ManifestCopy | undefined;
  readonly documentRecordHint?: RoutingInput['documentRecordHint'];
  /** The host's native handler entry, for cumulative document timings (`RequestTimings`). */
  readonly requestStartedAt?: number | undefined;
  /** How long the pointer's lookup took (`RequestTimings`). */
  readonly pointerMs: number;
  /** What the host says of the project: its responses are for the visitor let through alone. */
  readonly privateDelivery: boolean;
  /** The host's CSP collector path for the deployment, where it has one (`EdgeContext`). */
  readonly cspReportingPath: string | undefined;
  readonly servedAgain?: RoutingInput['servedAgain'];
  readonly observePassthrough?: RoutingInput['observePassthrough'];
}

/**
 * Live traffic: the two KV reads the pointer names, the manifest and the policy, overlap, so a
 * cold isolate pays one round trip for the pair rather than two in series. `reads` are the pair
 * where the host started them already, beside a wait of its own (`startReads`).
 */
export async function servePointerRequest(
  input: PointerRequest,
  serve: (input: ManifestRoutingInput) => Promise<Response>,
  reads?: PointerReads,
): Promise<Response> {
  const { request, url, env, ctx, runtime, host, pointer } = input;
  let documentRecordHint = input.documentRecordHint;
  if (
    documentRecordHint !== undefined &&
    (url.search !== '' || pointer.hasGates === true || pointer.requiresGate === true)
  ) {
    discardUnclaimedRecord(documentRecordHint);
    documentRecordHint = undefined;
  }
  const manifestStarted = runtime.now();
  const { policyLookup, manifestLookup } = reads ?? startReads(input);
  const answeredPolicy = (async () => {
    const lookup = await policyLookup;
    return { lookup, completedAt: runtime.now() };
  })();
  // A shipped file can leave before this read lands; let it fill memory for later requests.
  ctx.waitUntil(answeredPolicy);
  // A non-read request cannot be answered from a shipped file, image or page. One Worker needs
  // no routing tables to receive it, and runs the application's middleware itself. Keep the read
  // for its response's cache invalidations without putting it before dispatch or the first byte —
  // unless the pointer says the deployment declares a gate, by either marker: a request of a gated
  // route is its gate's to admit whatever its method (`routeOtherMethod`), and only the manifest says
  // which routes are. A deployment that declares none waits for nothing more than it did.
  const independent =
    request.method !== 'GET' &&
    request.method !== 'HEAD' &&
    pointer.app !== undefined &&
    pointer.app.functions === undefined &&
    pointer.hasGates !== true &&
    pointer.requiresGate !== true;
  const manifestReady = independent
    ? (async () => {
        const stored = await manifestLookup;
        return usableManifest(pointer, stored.kind === 'found' ? stored.value : undefined);
      })()
    : undefined;
  if (manifestReady !== undefined) {
    ctx.waitUntil(manifestReady);
  }
  const stored = independent ? MISSING : await manifestLookup;
  const manifestMs = runtime.now() - manifestStarted;
  const state = {
    ...manifestStateFromPointer({
      runtime,
      pointer,
      stored,
      pathname: url.pathname,
      privateDelivery: input.privateDelivery,
      cspReportingPath: input.cspReportingPath,
    }),
    // The pointer selected this name. A shipped file uses none of the policy's settings.
    policy: { id: pointer.policyId },
  };
  // With no routing manifest a request of any method may be of any gated route. The publisher's
  // pointer keeps that admission requirement independently of the manifest; a failed read must not
  // erase it.
  if (pointer.hasGates === true && state.manifest === undefined) {
    const reason = 'gate-manifest-unavailable';
    observeTerminal(host, {
      projectId: pointer.projectId,
      pathname: url.pathname,
      outcomeKind: reason,
      colo: coloOf(request) ?? '',
      manifestId: state.manifestId,
      policyId: pointer.policyId,
      pointerLookupMs: input.pointerMs,
      manifestLookupMs: manifestMs,
    });
    return serviceUnavailableResponse(reason);
  }
  const timings = {
    requestStartedAt: input.requestStartedAt,
    pointerMs: input.pointerMs,
    manifestMs,
    manifestOnlyMs: manifestMs,
    middlewareMs: undefined,
  };
  let ready: Promise<RoutingInput> | undefined;
  const initial = {
    request,
    url,
    env,
    ctx,
    runtime,
    host,
    state,
    timings,
    servedAgain: input.servedAgain,
    documentRecordHint,
    observePassthrough: input.observePassthrough,
  };
  const routing: DeferredRoutingInput = {
    ...initial,
    ...(manifestReady !== undefined && { manifestReady }),
    policyReady: () => {
      ready ??= (async () => {
        const { lookup, completedAt } = await answeredPolicy;
        return {
          ...initial,
          state: { ...state, policy: policyFromPointer(lookup, pointer) },
          // Documents, images and matching middleware still wait on both concurrent reads.
          timings: {
            ...timings,
            prerequisiteMs:
              input.requestStartedAt === undefined
                ? undefined
                : runtime.now() - input.requestStartedAt,
            manifestMs: Math.max(manifestMs, completedAt - manifestStarted),
            policyMs: completedAt - manifestStarted,
          },
        };
      })();
      return ready;
    },
  };
  return serve(routing);
}
