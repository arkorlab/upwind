import { isDeepStrictEqual } from 'node:util';

import type { RouteHas } from '@stayingupwind/core/bundle';
import {
  headerRulesFor,
  type HeaderRule,
  type ProjectManifest,
} from '@stayingupwind/core/manifest';
import { classifyStaticFile } from '@stayingupwind/core/request';

import type { CheckedStack } from './answers.ts';
import {
  carryingEach,
  escaping,
  fixedAsRouted,
  lackingEach,
  type WitnessClass,
} from './escaping.ts';
import { routedReads } from './routing-reads.ts';

/** A request as it is made: its headers and its URL. */
interface Made {
  readonly headers: Readonly<Record<string, string>>;
  readonly url: URL;
}

interface RuleRequest extends Made {
  readonly what: string;
  /** The rule the request selects. */
  readonly rule: HeaderRule;
}

export interface RuleRequests {
  readonly requests: readonly RuleRequest[];
  /** What of the rules no request proves, in a verdict's words, where there is any. */
  readonly unproved?: readonly string[];
}

/** How many of the values its conditions match a rule's request is looked for with (`carryingEach`). */
const VALUES_TRIED = 8;

/**
 * Rules of this pathname whose fixed conditions — protocol ones, and ones over a header forwarding
 * takes off (`fixedAsRouted`) — permit this class of request.
 */
function applies(
  stack: CheckedStack,
  url: URL,
  sent: Readonly<Record<string, string>>,
  input: { readonly rule: HeaderRule; readonly requestClass: WitnessClass },
): boolean {
  const { rule, requestClass } = input;
  const fixed = {
    ...stack.manifest,
    headerRules: [
      {
        ...rule,
        has: (rule.has ?? []).filter((condition) => fixedAsRouted(condition, requestClass)),
        missing: (rule.missing ?? []).filter((condition) => fixedAsRouted(condition, requestClass)),
      },
    ],
  };
  const read = routedReads(url, sent);
  const pathOnly = { ...stack.manifest, headerRules: [{ ...rule, has: [], missing: [] }] };
  return (
    headerRulesFor(fixed, url, read).conditioned &&
    Object.keys(headerRulesFor(pathOnly, url, read).headers).length > 0
  );
}

/** What `rules` alone set on a request, as routing reads it. */
function setBy(
  stack: CheckedStack,
  rules: HeaderRule[],
  { url, headers }: Made,
): ReturnType<typeof headerRulesFor> {
  return headerRulesFor({ ...stack.manifest, headerRules: rules }, url, routedReads(url, headers));
}

/** Whether a request is one that `rule`, which holds for some requests alone, holds for. */
function selects(stack: CheckedStack, rule: HeaderRule, made: Made): boolean {
  return setBy(stack, [rule], made).conditioned;
}

/** A rule, and the others that set a header it sets as well, each list in the order of the manifest. */
interface Rivals {
  readonly among: HeaderRule[];
  readonly others: HeaderRule[];
}

/** Kept by manifest and rule: a list's patterns are compiled once for each it is (`compiledRules`). */
const rivals = new WeakMap<ProjectManifest, Map<HeaderRule, Rivals>>();

function rivalsOf({ manifest }: CheckedStack, rule: HeaderRule): Rivals {
  const known = rivals.get(manifest) ?? new Map<HeaderRule, Rivals>();
  rivals.set(manifest, known);
  let kept = known.get(rule);
  if (kept === undefined) {
    const names = new Set(Object.keys(rule.headers).map((name) => name.toLowerCase()));
    const among = (manifest.headerRules ?? []).filter((other) =>
      Object.keys(other.headers).some((name) => names.has(name.toLowerCase())),
    );
    kept = { among, others: among.filter((other) => other !== rule) };
    known.set(rule, kept);
  }
  return kept;
}

/**
 * Whether the headers of a request `rule` selects are other than they would be without that rule,
 * as they are not where a later one sets each again: only then does its answer say that the edge
 * has the rule at all.
 */
function shows(stack: CheckedStack, request: RuleRequest): boolean {
  const { among, others } = rivalsOf(stack, request.rule);
  return !isDeepStrictEqual(
    setBy(stack, among, request).headers,
    setBy(stack, others, request).headers,
  );
}

/** What a request for a rule is made of: the rule, and an ordinary request of its class. */
interface Asking {
  readonly rule: HeaderRule;
  readonly url: URL;
  readonly sent: Readonly<Record<string, string>>;
  readonly requestClass: WitnessClass;
}

/** The requests like an ordinary one that a rule selects, by each value the check finds for it. */
export function* requestsSelecting(stack: CheckedStack, asking: Asking): Generator<RuleRequest> {
  const { rule, url, sent, requestClass } = asking;
  // Fixed conditions already hold for this request class. Only movable fields need changing;
  // asking lackingEach to remove a protocol field would reject even one already absent.
  const movable = (conditions: readonly RouteHas[] = []): RouteHas[] =>
    conditions.filter((condition) => !fixedAsRouted(condition, requestClass));
  for (let nth = 0; nth < VALUES_TRIED; nth += 1) {
    const carried = carryingEach(sent, url, movable(rule.has), { requestClass, nth });
    const made =
      carried === undefined ? undefined : lackingEach(carried, movable(rule.missing), requestClass);
    if (carried !== undefined && made !== undefined && selects(stack, rule, made)) {
      const what = [carried.carried, made.lacked].filter((part) => part !== '').join(', ');
      yield { headers: made.headers, url: made.url, what: what || 'as it was asked', rule };
    }
  }
}

/**
 * `request` past the rules that set the headers of its own again (`over`), carrying what they ask a
 * request to lack (`escaping`), where its own rule selects it all the same.
 */
function requestPast(
  stack: CheckedStack,
  request: RuleRequest,
  over: HeaderRule[],
  requestClass: WitnessClass,
): RuleRequest | undefined {
  const target = {
    manifest: { ...stack.manifest, reservedRoutes: over },
    url: request.url,
    prover: '',
    exact: false,
    requestClass,
  };
  const past = escaping(target, request.headers, (headers, url) =>
    selects(stack, request.rule, { headers, url }),
  );
  return past.kind === 'escaped'
    ? {
        ...request,
        headers: past.headers,
        url: past.url,
        what: `${request.what}, ${past.carried}`,
      }
    : undefined;
}

/** The same condition names the same boolean test, whatever order or header casing it uses. */
function conditionKey(condition: RouteHas): string {
  const key = condition.type === 'header' ? condition.key?.toLowerCase() : condition.key;
  return JSON.stringify([condition.type, key, condition.value]);
}

/** Whether each condition of `asked` is one of `of` as well. */
function allAmong(asked: readonly RouteHas[] = [], of: readonly RouteHas[] = []): boolean {
  const tests = new Set(of.map((condition) => conditionKey(condition)));
  return asked.every((condition) => tests.has(conditionKey(condition)));
}

/** Whether every request `rule` selects is one `other` selects as well: it asks for nothing more. */
function asksNoMore(other: HeaderRule, rule: HeaderRule): boolean {
  return allAmong(other.has, rule.has) && allAmong(other.missing, rule.missing);
}

/** A condition, in a verdict's words. */
function conditionInWords({ type, key, value }: RouteHas): string {
  const named = [type === 'query' ? 'the query parameter' : `the ${type}`, key].join(' ').trim();
  return value === undefined ? named : `${named} as ${value}`;
}

/** What a rule asks of a request, in a verdict's words. */
function conditionsOf({ has = [], missing = [] }: HeaderRule): string {
  return [
    ...has.map((condition) => conditionInWords(condition)),
    ...missing.map((condition) => `without ${conditionInWords(condition)}`),
  ].join(', ');
}

/**
 * The request a rule is asked by: one that shows what the rule sets (`shows`), of those it selects
 * and those past the rules set over it, or else the first. And why no request proves the rule, where
 * the check finds none it selects, or none that shows it — but where none can be: every request it
 * selects is one another sets the same headers on.
 */
function requestFor(
  stack: CheckedStack,
  asking: Asking,
): { readonly request?: RuleRequest; readonly unproved?: string } {
  const { rule, requestClass } = asking;
  let first: RuleRequest | undefined;
  for (const request of requestsSelecting(stack, asking)) {
    if (shows(stack, request)) {
      return { request };
    }
    first ??= request;
  }
  const said = `a conditioned header rule applies to this path (${conditionsOf(rule)}), but`;
  if (first === undefined) {
    return {
      unproved: `${said} the check finds no request selecting it: no request proves it`,
    };
  }
  const ordinary = first;
  const over = rivalsOf(stack, rule).others.filter((other) => selects(stack, other, ordinary));
  const past = over.length === 0 ? undefined : requestPast(stack, first, over, requestClass);
  if (past !== undefined && shows(stack, past)) {
    return { request: past };
  }
  return over.length === 0 || over.some((other) => asksNoMore(other, rule))
    ? { request: first }
    : {
        request: first,
        unproved: `${said} each request the check finds selecting it selects another that sets the same headers: no request proves it`,
      };
}

/**
 * A request for each applicable conditioned rule that `sent` does not select, each to be held to
 * every rule of the manifest, and what of those rules no request proves.
 */
export function requestsForRules(
  stack: CheckedStack,
  url: URL,
  sent: Readonly<Record<string, string>>,
  rules: readonly HeaderRule[],
): RuleRequests {
  const classified = classifyStaticFile({
    method: 'GET',
    url,
    manifest: stack.manifest,
    deployment: stack.manifest.deployment,
  });
  // A file's witnesses are held to what their conditions select of it (`selectedBy`), a range
  // among them (Codex).
  const requestClass = classified?.kind === 'static-file' ? 'file-selection' : 'document';
  // A fixed host/front-line header, or a payload-only protocol field, cannot be changed to select a
  // rule while keeping a request of this class (`applies`). Other query/cookie/header values can.
  const asked = rules
    .filter((rule) => rule.has !== undefined || rule.missing !== undefined)
    .filter((rule) => !selects(stack, rule, { headers: sent, url }))
    .filter((rule) => applies(stack, url, sent, { rule, requestClass }))
    .map((rule) => requestFor(stack, { rule, url, sent, requestClass }));
  const unproved = asked.flatMap((each) => each.unproved ?? []);
  return {
    requests: asked.flatMap((each) => each.request ?? []),
    ...(unproved.length > 0 && { unproved }),
  };
}
