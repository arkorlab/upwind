import type { RouteEntry } from '@stayingupwind/core/manifest';
import { runtimeCacheOf, type RuntimeCacheSettings } from '@stayingupwind/host/delivery';

import { discardUnclaimedRecord } from '../cache/document-record-prefetch.ts';
import { type CachedDocumentInput, type RecordRead, startRecordRead } from '../cache/document.ts';
import type { GenerationKey } from '../cache/generation-loader.ts';
import { type MemberRead, startMemberRead, upgradesMember } from '../cache/member.ts';
import { disallowTieredRead } from '../cache/tiered-document.ts';
import type { EdgeContext } from '../strategies/context.ts';
import { loadShell, type ShellLoadResult } from '../strategies/shell-loader.ts';
import {
  type PredictedRecord,
  matchingRecord,
  predictedRecord,
  recordAdmission,
} from './document-record-hint.ts';
import type { HostedDocumentInput } from './hosted-document.ts';
import { generationKeyOf } from './hosted-route.ts';
import { judgeHeaderRulesAhead, type MiddlewareOutcome } from './middleware.ts';
import { abandonShellRead } from './observer.ts';

/** What a document's read ahead of the middleware is: the build's shell, or the entry's record. */
export type Preload =
  | PredictedRecord
  | { readonly kind: 'shell'; readonly entry: RouteEntry; readonly read: Promise<ShellLoadResult> }
  | {
      readonly kind: 'generation';
      readonly entry: RouteEntry;
      readonly key: GenerationKey;
      /** The record's read, and the build's shell beside a record this isolate holds nothing of. */
      readonly read: RecordRead;
      /** The member's own record beside the class shell's, when the policy upgrades members. */
      readonly member: MemberRead | undefined;
    };

/**
 * The member's own record, when the policy upgrades members: the route is a class (its pathname
 * the template of a dynamic route), the entry an App Router page's, and the request is for a
 * member of the class. Its read starts at once, beside the class shell's.
 */
export function memberReadFor(
  input: HostedDocumentInput,
  entry: RouteEntry,
  scopeId: string,
  pathname: string,
): MemberRead | undefined {
  const settings = runtimeCacheOf(input.edge.policy);
  if (!upgradesMember(settings, entry, pathname)) {
    return undefined;
  }
  // Keyed, as the runtime keys it, by the route the build filed the class under; by the template
  // where a manifest from before that was named says nothing of it.
  const route = entry.cache?.route ?? entry.pathname;
  return startMemberRead(input.edge, settings, { scopeId, route, pathname });
}

/**
 * Let a read the response will not wait for finish: it fills the isolate's memory for the next
 * request that wants it, and a read torn down with the response would fill nothing.
 */
export function abandon(edge: EdgeContext, preload: Preload | undefined): void {
  if (preload === undefined) return;
  disallowTieredRead(edge);
  if (preload.kind === 'predicted') {
    if (!preload.prefetch.claimed) preload.prefetch.cancel();
    return;
  }
  if (preload.kind === 'shell') {
    abandonShellRead(edge, preload.read);
    return;
  }
  preload.read.tiered?.cancel();
  preload.read.sample?.routed('abandoned');
  edge.ctx.waitUntil(preload.read.load);
  if (preload.read.shell !== undefined) {
    abandonShellRead(edge, preload.read.shell);
  }
  if (preload.member !== undefined) {
    edge.ctx.waitUntil(preload.member.pending);
  }
}

export function preloadFor(
  input: HostedDocumentInput,
  target: { readonly entry: RouteEntry; readonly pathname: string; readonly guessed: boolean },
): Preload {
  const { entry, pathname } = target;
  const key = generationKeyOf(input, entry);
  if (key === undefined) {
    return { kind: 'shell', entry, read: loadShell(entry.shell, input.resolved.shell, input.edge) };
  }
  const settings = runtimeCacheOf(input.edge.policy);
  // Beside a member's own record, the build's shell is not read ahead (`startRecordRead`). Nor
  // beside the record of a route only guessed at, nor that route's member: a record and a shell, or
  // a class and a member, each read the data center's copy beside KV or storage, and a guess the
  // middleware does not bear out would hold four of the six connections a request has while the
  // route it did settle on read its own (`cache/document.ts`). The shell is read once the record
  // says it is the one to serve, and the member once the middleware has settled the route
  // (`memberFor`).
  const build =
    target.guessed || upgradesMember(settings, entry, pathname)
      ? undefined
      : { entry, resolved: input.resolved };
  const candidate = matchingRecord(input, entry, key, pathname);
  if (candidate !== undefined) return predictedRecord(input, entry, settings, candidate);
  const read = startRecordRead(input.edge, key, settings, build);
  const member = target.guessed ? undefined : memberReadFor(input, entry, key.scopeId, pathname);
  return { kind: 'generation', entry, key, read, member };
}

interface SelectedRoute {
  readonly entry: RouteEntry;
  readonly key: GenerationKey;
  readonly pathname: string;
  readonly middleware: MiddlewareOutcome;
  readonly settings: RuntimeCacheSettings;
}

function selectedHint(
  input: HostedDocumentInput,
  route: SelectedRoute,
  ready: Preload | undefined,
  considerHint: boolean,
) {
  const prefetch = considerHint
    ? matchingRecord(input, route.entry, route.key, route.pathname)
    : undefined;
  return prefetch === undefined
    ? undefined
    : { prefetch, localCopy: ready?.kind === 'predicted' ? ready.localCopy : undefined };
}

export function selectedRecordRead(
  input: HostedDocumentInput,
  route: SelectedRoute,
  ready: Preload | undefined,
): Pick<CachedDocumentInput, 'headerRules' | 'recordHint' | 'generationRead'> {
  const { edge } = input;
  const { entry, key, pathname, middleware, settings } = route;
  let headerRules = input.headerRules;
  let recordHint = edge.documentRecordHint;
  if (recordHint !== undefined) {
    headerRules ??= judgeHeaderRulesAhead(edge, input.manifest, input.url, input.request.headers);
    if (recordAdmission(input, route, middleware, headerRules.response) !== 'public') {
      discardUnclaimedRecord(recordHint);
      recordHint = undefined;
    }
  }

  if (ready?.kind === 'generation' && ready.read.tiered === undefined)
    return { headerRules, recordHint, generationRead: ready.read };
  const hint = selectedHint(input, route, ready, recordHint !== undefined);
  // The primary record is started before a possible member read. Where the latter also races storage
  // or a HEAD reads no body, keep the two build-shell connections available.
  const build =
    upgradesMember(settings, entry, pathname) || input.request.method === 'HEAD'
      ? undefined
      : { entry, resolved: input.resolved, hint };
  const generationRead =
    ready?.kind === 'generation' ? ready.read : startRecordRead(edge, key, settings, build);
  const tiered = generationRead.tiered;
  if (tiered === undefined) return { headerRules, recordHint, generationRead };
  if (input.manifest.gates !== undefined) {
    generationRead.sample?.tierSkipped('gate');
  } else if (upgradesMember(settings, entry, pathname)) {
    generationRead.sample?.tierSkipped('member');
  } else {
    headerRules ??= judgeHeaderRulesAhead(edge, input.manifest, input.url, input.request.headers);
    const admission = recordAdmission(
      input,
      { ...route, afterNegotiation: true },
      middleware,
      headerRules.response,
    );
    if (admission === 'public' || admission === 'shell') {
      tiered.selected(pathname, input.request.signal, generationRead.shell, admission === 'shell');
      return { headerRules, recordHint, generationRead };
    }
    generationRead.sample?.tierSkipped(admission);
  }
  // A regional record already known to be older cannot wait for approval of a refused route.
  tiered.cancel();
  return { headerRules, recordHint, generationRead };
}
