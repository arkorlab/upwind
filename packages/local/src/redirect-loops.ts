import type { DeploymentBundle, RouteHas } from '@stayingupwind/core/bundle';
import { headerRulesFor, type HeaderRule, requestPathOf } from '@stayingupwind/core/manifest';

import {
  answerTo,
  type CheckedStack,
  failed,
  forwarded,
  skipped,
  type Verdict,
} from './answers.ts';
import { proverNavigation } from './browsers.ts';
import { jarOf } from './cookie-jar.ts';
import { fixedAsRouted, literalsOf } from './escaping.ts';
import { type Ask, askEach, settled } from './in-order.ts';
import { SPELLED_SEGMENT, spelledBy } from './middleware-probe.ts';
import {
  answeredOf,
  COOKIE,
  MAX_REDIRECTS,
  redirectHeaders,
  redirectsFrom,
  type Sent,
} from './redirects.ts';
import { routedReads } from './routing-reads.ts';
import { requestsSelecting } from './rule-witnesses.ts';
import { type CheckShard, keysInShard } from './sharding.ts';

/**
 * The redirects a build answers with no page behind them — each of `next.config`, and each page it
 * prerendered as one (`redirect()`) — held to end somewhere. `next build` takes one that leads back
 * to itself without a word: `/About` to `/about`, which its own pattern matches, as Next.js matches
 * a rule's in any case. A visitor is then shown the browser's error in place of the page, and the
 * rest of the check passes it over: what a rule claims is the application's (`CLAIMED`), and a page
 * held as a redirect is no route of the manifest.
 *
 * Where each leads is read off the build first, and one is asked for only where the build's own
 * redirects lead on past as many as a browser follows (`endless`): a build whose redirects all end
 * costs no request here. What fails is what the stack then answers, followed as a browser does.
 */

type Route = DeploymentBundle['routing']['beforeMiddleware'][number];

/** A request a redirect takes, and where it leads it. */
interface Led {
  readonly sent: Sent;
  readonly location: string;
}

/** The redirects of a build, as the check reads off them where a request is led. */
interface Redirects {
  /**
   * Each of `next.config`, and Next.js's own about the slash a path ends with, in reverse: the first
   * redirect that takes a request answers it, where of rules that set a header, as which core reads
   * them here (`ruleOf`), the last wins.
   */
  readonly rules: HeaderRule[];
  /** Those of them that ask of the host they are asked under. */
  readonly hosted: HeaderRule[];
  /** Where each page prerendered as a redirect leads, by the path it is asked for at. */
  readonly pages: ReadonlyMap<string, string>;
  /** The hosts the site goes by: those the stack was given, and those the rules name. */
  readonly hosts: ReadonlySet<string>;
}

/** A redirect of the build, by what the check finds that it takes. */
interface Redirect {
  /** What a project has it under: a rule's `source`, or a page's path. */
  readonly at: string;
  /** What it is, in a verdict's words. */
  readonly named: string;
  readonly led: readonly Led[];
  /** Whether it may lead round a request that the check finds none of. */
  readonly unproved: boolean;
}

/** Why a redirect that may lead round is not followed. */
const NO_REQUEST =
  'a redirect of next.config the check finds no request for: no request proves that it ends';

/** The headers that name the host a request is made under, which a rule may ask of as of the host. */
const HOST_HEADERS: ReadonlySet<string> = new Set(['host', 'x-forwarded-host']);
/** A host as a condition names one: a pattern of several names none. */
const HOSTNAME = /^[a-z\d-]+(?:\.[a-z\d-]+)*$/iu;
/** What is left of a pattern's syntax in a path spelled of it, but for what a `\` escapes there. */
const UNFILLED = /(?<!\\)[(*+:?{]/u;
/** A value of the request's in a `Location`, as Next.js compiles a rule's destination. */
const REFERENCE = /\$(?:\d+|[A-Za-z_]\w*)/gu;
/** How many of the URLs a browser is led through a verdict says, where none of them comes again. */
const WAY_SAID = 4;

/** Where an answer of `status` with `headers` redirects a browser, however it spells their names. */
function locationOf(
  status: number | undefined,
  headers: Readonly<Record<string, string | readonly string[]>> = {},
): string | undefined {
  const value = Object.entries(headers).find(([name]) => name.toLowerCase() === 'location')?.[1];
  const location = typeof value === 'string' ? value : value?.[0];
  return location !== undefined && redirectHeaders(status ?? 0, { location })
    ? location
    : undefined;
}

/** `conditions`, with one over a header that names the host as the one over the host it amounts to. */
function hostsAsHosts(conditions: readonly RouteHas[] = []): RouteHas[] {
  return conditions.map((condition) => {
    const { type, key = '', value } = condition;
    return type === 'header' && HOST_HEADERS.has(key.toLowerCase())
      ? { type: 'host', value }
      : condition;
  });
}

/** A redirect of `next.config` as a rule that sets its `Location`, for core to judge (`ledTo`). */
function ruleOf({ sourceRegex, has, missing }: Route, location: string): HeaderRule {
  return {
    sourceRegex,
    has: hostsAsHosts(has),
    missing: hostsAsHosts(missing),
    headers: { location },
  };
}

/** Every condition of a rule, whether it is to hold or not to. */
function conditionsOf({ has = [], missing = [] }: HeaderRule): readonly RouteHas[] {
  return [...has, ...missing];
}

/** Whether a rule asks of the host a request is made under. */
function asksHost(rule: HeaderRule): boolean {
  return conditionsOf(rule).some(({ type }) => type === 'host');
}

/** The hosts a rule asks for by name. */
function hostsNamed(rule: HeaderRule): string[] {
  const patterns = conditionsOf(rule).filter(({ type }) => type === 'host');
  const named = patterns.flatMap(({ value }) => (value === undefined ? [] : literalsOf(value)));
  return named.filter((host) => HOSTNAME.test(host) && URL.canParse(`https://${host}/`));
}

/** The hosts the stack was given for the site. */
function hostsGiven({ siteOrigins = [] }: CheckedStack): string[] {
  return siteOrigins.map((origin) => new URL(origin).host);
}

/** `pathname` without the slash it ends with, as a page is found with it and without. */
function slashless(pathname: string): string {
  return pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

/** Where `rules` lead a request, as routing reads it: nowhere where none of them takes it. */
function ledTo(
  stack: CheckedStack,
  rules: HeaderRule[],
  { url, headers }: Sent,
): string | undefined {
  const manifest = { ...stack.manifest, headerRules: rules };
  return headerRulesFor(manifest, url, routedReads(url, headers)).headers['location'];
}

/**
 * Where the build redirects `sent`, if it does: by any of its redirects under a host the site goes
 * by. Under another — a site of its own, for all the build says — by one alone that asks of the
 * host, as the pattern of several may take it.
 */
function redirected(stack: CheckedStack, redirects: Redirects, sent: Sent): string | undefined {
  const { rules, hosted, pages, hosts } = redirects;
  return hosts.has(sent.url.host)
    ? (ledTo(stack, rules, sent) ?? pages.get(slashless(sent.url.pathname)))
    : ledTo(stack, hosted, sent);
}

/** The request a browser led to `location` goes on with: its query with it, as a rule hands it on. */
function onwardOf({ sent, location }: Led): Sent | undefined {
  if (!URL.canParse(location, sent.url)) {
    return undefined;
  }
  const url = new URL(location, sent.url);
  for (const [name, value] of sent.url.searchParams) {
    if (!url.searchParams.has(name)) url.searchParams.append(name, value);
  }
  return { url, headers: forwarded(url, sent.headers) };
}

/** Whether the build's redirects lead a browser on from `led` past as many as it follows. */
function endless(stack: CheckedStack, redirects: Redirects, led: Led): boolean {
  let sent = onwardOf(led);
  for (let hops = 1; sent !== undefined && hops <= MAX_REDIRECTS; hops += 1) {
    const location = redirected(stack, redirects, sent);
    sent = location === undefined ? undefined : onwardOf({ sent, location });
  }
  return sent !== undefined;
}

/** The paths a rule of this `source` may take, as `spelledBy` guesses them, its escapes undone. */
function pathsSpelled(source: string | undefined): string[] {
  const spelled = spelledBy(source, { basePath: '' }).filter((path) => !UNFILLED.test(path));
  return [...new Set(spelled.map((path) => path.replaceAll(/\\(.)/gu, '$1')))];
}

/** A request like `plain` that `rule` takes, with what it asks for, and where it leads: if any. */
function ledBy(stack: CheckedStack, rule: HeaderRule, plain: Sent): Led[] {
  const { url, headers } = plain;
  const [sent] =
    conditionsOf(rule).length === 0
      ? [plain]
      : requestsSelecting(stack, { rule, url, sent: headers, requestClass: 'document' });
  const location = sent === undefined ? undefined : ledTo(stack, [rule], sent);
  return sent === undefined || location === undefined ? [] : [{ sent, location }];
}

/** Those of `conditions` every request answers alike as it is handed on: under HTTPS, say. */
function fixedOf(conditions: readonly RouteHas[] = []): RouteHas[] {
  return conditions.filter((each) => each.type !== 'host' && fixedAsRouted(each, 'document'));
}

/**
 * Whether a rule the check finds no request for may lead one round all the same: not where no
 * request handed on is one it takes (`fixedOf`), nor where what it leads to ends whatever it takes
 * of a request. `led` is where a sample of it leads.
 */
function mayBeEndless(
  stack: CheckedStack,
  redirects: Redirects,
  { has, missing, headers }: HeaderRule,
  led: Led,
): boolean {
  const anywhere = { sourceRegex: '', has: fixedOf(has), missing: fixedOf(missing), headers };
  const host = onwardOf(led)?.url.host;
  const varies = headers['location'] !== led.location;
  return (
    ledTo(stack, [anywhere], led.sent) !== undefined &&
    ((varies && host !== undefined && redirects.hosts.has(host)) || endless(stack, redirects, led))
  );
}

/**
 * A redirect of `next.config`, by the requests it takes at the paths its `source` spells: under the
 * site's own host, or — where it asks of the host — under each it names or the stack was given, and
 * the one it leads to, which a pattern of several may take as well.
 */
function redirectOf(
  stack: CheckedStack,
  redirects: Redirects,
  { source, rule }: { readonly source?: string | undefined; readonly rule: HeaderRule },
  plain: Sent,
): Redirect {
  const { sourceRegex, headers } = rule;
  const location = (headers['location'] ?? '').replaceAll(REFERENCE, () => SPELLED_SEGMENT);
  const onto = onwardOf({ sent: plain, location })?.url ?? stack.site;
  const hosts = asksHost(rule)
    ? new Set([stack.site.host, ...hostsGiven(stack), ...hostsNamed(rule), onto.host])
    : [stack.site.host];
  const led = [...hosts].flatMap((host) => {
    const site = new URL(`https://${host}/`);
    const asked = forwarded(site, plain.headers);
    return pathsSpelled(source).flatMap((path) =>
      ledBy(stack, rule, { url: new URL(path, site), headers: asked }),
    );
  });
  return {
    at: source ?? sourceRegex,
    named: `the redirect of next.config from ${source ?? sourceRegex}`,
    led,
    unproved: led.length === 0 && mayBeEndless(stack, redirects, rule, { sent: plain, location }),
  };
}

/** `url` as a verdict says it: by its path alone, under the site's own host. */
function saidOf(site: URL, url: URL): string {
  return url.host === site.host ? `${url.pathname}${url.search}` : url.href;
}

/** The URLs a browser is led through, to the first it comes back to, in a verdict's words. */
function wayInWords(site: URL, way: readonly URL[]): string {
  const said = way.map((url) => saidOf(site, url));
  const again = said.findIndex((url, at) => said.indexOf(url) < at);
  const shown = said.slice(0, again === -1 ? WAY_SAID : again + 1);
  return [...shown, ...(again === -1 && said.length > WAY_SAID ? ['…'] : [])].join(' → ');
}

/**
 * A redirect followed from `sent` as a browser follows it — with the cookies it is set on the way,
 * so that one which sets a cookie and comes back for it ends — for as long as a redirect of the
 * build answers. One that never ends fails, but where it goes round under a host that nothing says
 * is the site's: another site may answer there, and no request of this one's proves which.
 */
async function followed(
  stack: CheckedStack,
  redirects: Redirects,
  { named, sent }: { readonly named: string; readonly sent: Sent },
): Promise<readonly [string, Verdict]> {
  const { url, headers } = sent;
  const asked = saidOf(stack.site, url);
  const answer = await answerTo(url, { via: stack.url, headers, headersOnly: true });
  if (typeof answer === 'string') {
    return [asked, failed(answer)];
  }
  const from = {
    answered: answeredOf(answer),
    url,
    headers,
    jar: jarOf(headers[COOKIE], { document: url }),
    onward: (next: Sent): Sent | undefined => {
      const made = { url: next.url, headers: forwarded(next.url, next.headers) };
      return redirected(stack, redirects, made) === undefined ? undefined : made;
    },
  };
  const { steps, failure } = await redirectsFrom(stack, from, new Map());
  if (failure === undefined) {
    return [asked, failed(undefined)];
  }
  const way = [url, ...steps.map((step) => step.url)];
  const reason = `${named} (${wayInWords(stack.site, way)}), ${failure}`;
  const strange = way.find(({ host }) => !redirects.hosts.has(host))?.host;
  return [
    asked,
    strange === undefined
      ? failed(reason)
      : skipped(
          `${reason} — if the site answers at ${strange}, which is no hostname the check was given`,
        ),
  ];
}

/** What is asked of a redirect: a request it leads round, where the check finds one, or nothing. */
function asksOf(
  stack: CheckedStack,
  redirects: Redirects,
  { at, named, led, unproved }: Redirect,
): Ask[] {
  const round = led.find((each) => endless(stack, redirects, each));
  if (round !== undefined) {
    return [() => followed(stack, redirects, { named, sent: round.sent })];
  }
  return unproved ? [settled(at, skipped(NO_REQUEST))] : [];
}

/** Every redirect of the build: those of `next.config`, then the pages prerendered as one. */
export async function checkRedirects(
  stack: CheckedStack,
  tally: { add(asked: string, verdict: Verdict): void },
  { prover, shard }: { readonly prover: string; readonly shard?: CheckShard | undefined },
): Promise<void> {
  const { bundle, site } = stack;
  const plain = { url: site, headers: forwarded(site, proverNavigation(prover)) };
  const routed = bundle.routing.beforeMiddleware.flatMap((route) => {
    const location = locationOf(route.status, route.headers);
    return location === undefined ? [] : [{ ...route, rule: ruleOf(route, location) }];
  });
  const prerendered = bundle.prerenders.flatMap(({ pathname, initialStatus, initialHeaders }) => {
    const location = locationOf(initialStatus, initialHeaders);
    const path = requestPathOf(pathname);
    return location === undefined || path === undefined
      ? []
      : [{ pathname, location, sent: { ...plain, url: new URL(path, site) } }];
  });
  const rules = routed.map(({ rule }) => rule).toReversed();
  const redirects: Redirects = {
    rules,
    hosted: rules.filter((rule) => asksHost(rule)),
    pages: new Map(prerendered.map((page) => [slashless(page.sent.url.pathname), page.location])),
    hosts: new Set([site.host, ...hostsGiven(stack), ...rules.flatMap((rule) => hostsNamed(rule))]),
  };
  const each: Redirect[] = [
    // Next.js's own, which put a slash on a path or take it off, go round with none but another's.
    ...routed
      .filter(({ priority }) => priority !== true)
      .map((route) => redirectOf(stack, redirects, route, plain)),
    ...prerendered.map(({ pathname: at, ...led }) => {
      const named = 'the redirect it was prerendered as';
      return { at, named, led: [led], unproved: false };
    }),
  ];
  const selected = keysInShard([...new Set(each.map(({ at }) => at))], shard);
  const asks = each
    .filter(({ at }) => selected.has(at))
    .flatMap((redirect) => asksOf(stack, redirects, redirect));
  await askEach(stack, tally, asks);
}
