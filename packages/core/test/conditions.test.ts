import { describe, expect, it, vi } from 'vitest';

import type { RouteHas } from '../src/bundle/schema.ts';
import { buildProjectManifest } from '../src/manifest/manifest.ts';
import {
  anyBypassHolds,
  bypassForHolds,
  type ListReading,
  passesOnEveryAgent,
  wantsBlockingMetadata,
} from '../src/request/blocking-metadata.ts';
import {
  anyConditionHolds,
  conditionReadingOf,
  conditionsHold,
  matcherConditionsHold,
  mayHoldForDocument,
  withCookiesRead,
} from '../src/request/conditions.ts';
import { ROUTER_REQUEST_HEADERS } from '../src/request/constants.ts';

const url = new URL('https://app.example.test/page?preview=1');

const NO_HEADERS = new Headers();

function withCookie(cookie: string): Headers {
  return new Headers({ cookie });
}

function askedWith(query: string): URL {
  return new URL(`https://app.example.test/page${query}`);
}

/** What Next.js emits as a PPR route's `bypassFor`: any one of these skips the cache. */
const bypassFor: RouteHas[] = [
  { type: 'header', key: 'next-action' },
  { type: 'header', key: 'content-type', value: 'multipart/form-data;.*' },
];

describe('route conditions', () => {
  it('bypass on any one condition, as Next.js reads a prerender bypass list', () => {
    expect(anyConditionHolds(bypassFor, url, new Headers({ 'next-action': 'abc' }))).toBe(true);
    expect(
      anyConditionHolds(
        bypassFor,
        url,
        new Headers({ 'content-type': 'multipart/form-data; boundary=x' }),
      ),
    ).toBe(true);
    expect(anyConditionHolds(bypassFor, url, new Headers({ 'content-type': 'text/plain' }))).toBe(
      false,
    );
    expect(anyConditionHolds([], url, new Headers())).toBe(false);
  });

  it('require every condition of a rule, unlike a bypass list', () => {
    expect(
      conditionsHold({ has: bypassFor }, url, new Headers({ 'next-action': 'abc' }), 'next'),
    ).toBe(false);
    expect(
      conditionsHold(
        { has: [{ type: 'query', key: 'preview', value: '1' }] },
        url,
        new Headers(),
        'next',
      ),
    ).toBe(true);
  });

  /** As Next.js's own server closes a rule's pattern (`matchHas`): `^value$`, with no group. */
  it.each([
    { value: 'admin', supplied: 'admin', matches: true },
    { value: 'admin', supplied: 'superadmin', matches: false },
    { value: 'admin', supplied: 'administrator', matches: false },
    { value: '^admin$', supplied: 'admin', matches: true },
    { value: '^admin$', supplied: 'superadmin', matches: false },
    { value: '(?<role>admin)', supplied: 'superadmin', matches: false },
    { value: '(?<role>.*)admin', supplied: 'superadmin', matches: true },
    // Each end holds the alternative beside it alone.
    { value: 'admin|owner', supplied: 'admins', matches: true },
    { value: 'admin|owner', supplied: 'co-owner', matches: true },
    { value: 'admin|owner', supplied: 'superadmin', matches: false },
    // The pattern, not its text.
    { value: 'a+b', supplied: 'aab', matches: true },
    { value: 'a+b', supplied: 'a+b', matches: false },
    // No pattern at all is its text.
    { value: '[', supplied: '[', matches: true },
    { value: '[', supplied: 'other', matches: false },
    // An empty pattern asks for none.
    { value: '', supplied: 'anything', matches: true },
  ])('holds a rule by the whole of a value: $value against $supplied', (example) => {
    const condition: RouteHas = { type: 'header', key: 'x-role', value: example.value };
    const headers = new Headers({ 'x-role': example.supplied });

    expect(conditionsHold({ has: [condition] }, url, headers, 'next')).toBe(example.matches);
    expect(conditionsHold({ missing: [condition] }, url, headers, 'next')).toBe(!example.matches);
    expect(matcherConditionsHold({ has: [condition] }, url, headers, 'next')).toBe(example.matches);
  });

  /**
   * The Functions of a build an earlier adapter made hand the router each pattern as the build wrote
   * it, which takes a part of a value too, and an empty cookie. Read otherwise at the edge, a redirect
   * one of them does not follow was taken to claim a page behind a gate.
   */
  it.each([
    { condition: { type: 'header', key: 'x-role', value: 'admin' }, matches: true },
    { condition: { type: 'header', key: 'x-role', value: '^admin$' }, matches: false },
    // Its own text, which a pattern left open is only in a build of 0.9.0 or before.
    { condition: { type: 'header', key: 'x-text', value: 'a+b' }, matches: true },
    { condition: { type: 'cookie', key: 'empty' }, matches: true },
    { condition: { type: 'header', key: 'x-none' }, matches: false },
  ] as const)(
    'reads a rule of an earlier build as its router does: $condition',
    ({ condition, matches }) => {
      const headers = new Headers({
        'x-role': 'superadmin',
        'x-text': 'a+b',
        'x-none': '',
        cookie: 'empty=',
      });

      expect(conditionReadingOf({})).toBe('router');
      expect(conditionReadingOf({ routesAsWritten: true })).toBe('next');
      expect(conditionReadingOf({ routesAsWritten: 1 })).toBe('next');
      expect(conditionsHold({ has: [condition] }, url, headers, 'router')).toBe(matches);
      expect(conditionsHold({ missing: [condition] }, url, headers, 'router')).toBe(!matches);
      expect(matcherConditionsHold({ has: [condition] }, url, headers, 'router')).toBe(matches);
    },
  );

  /**
   * Which adapter built a deployment its manifest does not say, and 0.9.0's Function takes a value for
   * a match where it is the pattern's own text, as 0.10.0's does not; both match a cookie as it was
   * sent, and those after them decode it. Read as the last of them does, and as any of them would have
   * a middleware run. The edge takes no side between them (`pattern-cost.test.ts`).
   */
  it.each([
    {
      condition: { type: 'header', key: 'x-text', value: '^a+b$' },
      sent: { 'x-text': '^a+b$' },
      matches: false,
    },
    {
      condition: { type: 'cookie', key: 'plan', value: '^pro$' },
      sent: { cookie: 'plan=p%72o' },
      matches: true,
    },
    {
      condition: { type: 'cookie', key: 'plan', value: '^p%72o$' },
      sent: { cookie: 'plan=p%72o' },
      matches: false,
    },
  ] as const)(
    'reads a rule its Functions read by their release as the last of them does: $condition',
    ({ condition, sent, matches }) => {
      const headers = new Headers(sent);

      expect(conditionsHold({ has: [condition] }, url, headers, 'router')).toBe(matches);
      expect(conditionsHold({ missing: [condition] }, url, headers, 'router')).toBe(!matches);
      expect(matcherConditionsHold({ has: [condition] }, url, headers, 'router')).toBe(true);
    },
  );

  /** A rule for one host is not another's: a redirect from the one to the other would never end. */
  it.each([
    { host: 'example.com', matches: true },
    { host: 'EXAMPLE.com:8080', matches: true },
    { host: 'www.example.com', matches: false },
    { host: 'example.com.other.test', matches: false },
  ])('holds a rule for the host it names, and no other: $host', ({ host, matches }) => {
    const asked = new URL(`https://${host}/page`);
    const named: RouteHas = { type: 'host', value: 'example.com' };

    expect(conditionsHold({ has: [named] }, asked, NO_HEADERS, 'next')).toBe(matches);
    expect(conditionsHold({ missing: [named] }, asked, NO_HEADERS, 'next')).toBe(!matches);
    expect(matcherConditionsHold({ has: [named] }, asked, NO_HEADERS, 'next')).toBe(matches);
  });

  /** As the router reads one, and as Next.js writes the crawlers it names there to be read. */
  it.each([
    { value: 'admin', supplied: 'superadmin', matches: true },
    { value: '^admin$', supplied: 'superadmin', matches: false },
    { value: '(?<role>admin)', supplied: 'superadmin', matches: true },
    { value: 'a+b', supplied: 'a+b', matches: true },
    { value: '[', supplied: '[', matches: true },
    { value: '[', supplied: 'other', matches: false },
  ])('finds what a bypass list names within a value: $value in $supplied', (example) => {
    const condition: RouteHas = { type: 'header', key: 'x-role', value: example.value };

    expect(anyConditionHolds([condition], url, new Headers({ 'x-role': example.supplied }))).toBe(
      example.matches,
    );
  });

  it.each([
    { condition: { type: 'header', key: 'x-empty' }, cookie: '', matches: false },
    { condition: { type: 'query', key: 'empty' }, cookie: '', matches: false },
    { condition: { type: 'cookie', key: 'empty' }, cookie: 'empty=', matches: false },
    { condition: { type: 'cookie', key: 'empty', value: '.*' }, cookie: 'empty=', matches: false },
    {
      condition: { type: 'cookie', key: 'role', value: '^admin$' },
      cookie: 'role=user; role=admin',
      matches: true,
    },
    {
      condition: { type: 'cookie', key: 'role', value: '^admin$' },
      cookie: 'role=admin; role=user',
      matches: false,
    },
    { condition: { type: 'cookie', key: 'role' }, cookie: 'role =admin', matches: false },
    {
      condition: { type: 'cookie', key: 'token', value: '^a=b$' },
      cookie: 'token=a=b',
      matches: true,
    },
  ] as const)(
    'takes an empty value for none, and the last of a cookie: $condition with $cookie',
    (example) => {
      const headers = new Headers({ 'x-empty': '', cookie: example.cookie });
      const asked = new URL('https://app.example.test/page?empty=');

      expect(conditionsHold({ has: [example.condition] }, asked, headers, 'next')).toBe(
        example.matches,
      );
      expect(conditionsHold({ missing: [example.condition] }, asked, headers, 'next')).toBe(
        !example.matches,
      );
    },
  );

  /**
   * GHSA-v3w4-h9c5-whmh: what a middleware guards may read any value of a key the request repeats,
   * so its matcher is held to all of them. Every row is asked in both orders where it matters: one
   * value alone, the first or the last, decided it before.
   */
  describe("a query key the request repeats, in a middleware's matcher", () => {
    const named: RouteHas = { type: 'query', key: 'resource', value: 'private' };
    const open: RouteHas = { type: 'query', key: 'resource', value: 'public' };

    it.each([
      { query: '', has: false, missing: true },
      { query: '?other=private', has: false, missing: true },
      { query: '?resource=private', has: true, missing: true },
      { query: '?resource=public', has: false, missing: false },
      { query: '?resource=private&resource=public', has: true, missing: true },
      { query: '?resource=public&resource=private', has: true, missing: true },
      { query: '?resource=public&resource=private&resource=public', has: true, missing: true },
      { query: '?resource=public&resource=public', has: false, missing: false },
      { query: '?resource=public&resource=', has: false, missing: true },
      { query: '?resource=&resource=public', has: false, missing: true },
      // One key, however either occurrence of it is spelled, and whatever is between them.
      { query: '?resource=public&%72esourc%65=private', has: true, missing: true },
      { query: '?%72esource=private&x=1&resource=public', has: true, missing: true },
      { query: '?resource=public&resource=%70rivate', has: true, missing: true },
      // Another key than the one asked for: a query key's case is its own.
      { query: '?resource=public&Resource=private', has: false, missing: false },
    ])('is read by every value: $query', ({ query, has, missing }) => {
      expect(matcherConditionsHold({ has: [named] }, askedWith(query), NO_HEADERS, 'next')).toBe(
        has,
      );
      expect(matcherConditionsHold({ missing: [open] }, askedWith(query), NO_HEADERS, 'next')).toBe(
        missing,
      );
    });

    /** The table Next.js's own routers are held to (`prepare-destination.test.ts`). */
    it.each([
      { query: '?skip=', any: false, every: false },
      { query: '?skip', any: false, every: false },
      { query: '?skip=1', any: true, every: true },
      { query: '?skip=&skip=', any: false, every: false },
      { query: '?skip&skip', any: false, every: false },
      { query: '?skip=&skip=1', any: true, every: false },
      { query: '?skip=1&skip=', any: true, every: false },
      { query: '?skip=1&skip=2', any: true, every: true },
    ])('counts an empty value as an absent one: $query', ({ query, any, every }) => {
      for (const condition of [
        { type: 'query', key: 'skip' },
        { type: 'query', key: 'skip', value: '.*' },
      ] satisfies RouteHas[]) {
        expect(
          matcherConditionsHold({ has: [condition] }, askedWith(query), NO_HEADERS, 'next'),
        ).toBe(any);
        expect(
          matcherConditionsHold({ missing: [condition] }, askedWith(query), NO_HEADERS, 'next'),
        ).toBe(!every);
      }
    });

    /** As Next.js's own server matches a condition; `@next/routing` takes a part of a value too. */
    it.each([
      { query: '?resource=public-draft', has: false },
      { query: '?resource=notpublic', has: false },
      { query: '?resource=public&resource=public-draft', has: true },
    ])('finds a key by a whole value alone: $query', ({ query, has }) => {
      expect(matcherConditionsHold({ missing: [open] }, askedWith(query), NO_HEADERS, 'next')).toBe(
        true,
      );
      expect(matcherConditionsHold({ has: [open] }, askedWith(query), NO_HEADERS, 'next')).toBe(
        has,
      );
    });

    /** Next.js's own server passes the middleware over for the second (`^public|open$`). */
    it.each([
      { query: '?resource=open', missing: false },
      { query: '?resource=public-draft', missing: true },
    ])('closes a choice asked to be missing in a group: $query', ({ query, missing }) => {
      const choice: RouteHas = { type: 'query', key: 'resource', value: 'public|open' };

      expect(
        matcherConditionsHold({ missing: [choice] }, askedWith(query), NO_HEADERS, 'next'),
      ).toBe(missing);
    });

    it('matches a pattern with a group against each value', () => {
      const grouped: RouteHas = { type: 'query', key: 'role', value: '^(?<role>admin|owner)$' };

      for (const query of ['?role=user&role=owner', '?role=owner&role=user']) {
        expect(
          matcherConditionsHold({ has: [grouped] }, askedWith(query), NO_HEADERS, 'next'),
        ).toBe(true);
        expect(
          matcherConditionsHold({ missing: [grouped] }, askedWith(query), NO_HEADERS, 'next'),
        ).toBe(true);
      }

      const all = askedWith('?role=admin&role=owner');

      expect(matcherConditionsHold({ missing: [grouped] }, all, NO_HEADERS, 'next')).toBe(false);
    });

    it('holds each condition of a matcher by a value of its own', () => {
      const both = { has: [named, open] };

      expect(
        matcherConditionsHold(
          both,
          askedWith('?resource=public&resource=private'),
          NO_HEADERS,
          'next',
        ),
      ).toBe(true);
      expect(matcherConditionsHold(both, askedWith('?resource=private'), NO_HEADERS, 'next')).toBe(
        false,
      );
    });

    /**
     * Next.js's own server reads the first value of a repeated cookie and `@next/routing` the last,
     * and the code behind the middleware may read either.
     */
    it('reads a cookie the request repeats by every value of it', () => {
      const admin: RouteHas = { type: 'cookie', key: 'role', value: 'admin' };
      const holds = (rule: { has: RouteHas[] } | { missing: RouteHas[] }, cookie: string) =>
        matcherConditionsHold(rule, url, withCookie(cookie), 'next');

      for (const cookie of ['role=user; role=admin', 'role=admin; role=user']) {
        expect(holds({ has: [admin] }, cookie)).toBe(true);
        expect(holds({ missing: [admin] }, cookie)).toBe(true);
      }

      expect(holds({ missing: [admin] }, 'role=admin; role=admin')).toBe(false);
      expect(holds({ missing: [admin] }, 'role=admin; role=')).toBe(true);
      expect(holds({ has: [admin] }, 'role=user; role=user')).toBe(false);
    });

    /** `if (!hasItem.value && value)`: the server finds no cookie in an empty one. */
    it('takes an empty cookie for none', () => {
      const session: RouteHas = { type: 'cookie', key: 'session' };
      const absent = (cookie: string): boolean =>
        matcherConditionsHold({ missing: [session] }, url, withCookie(cookie), 'next');

      expect(absent('session=')).toBe(true);
      expect(absent('session=a; session=')).toBe(true);
      expect(absent('session=a')).toBe(false);
    });

    /** The router the Function hands a middleware's matchers to reads the last value alone. */
    it('reads a repeated cookie ahead of a router that reads one value', () => {
      const admin: RouteHas = { type: 'cookie', key: 'role', value: 'admin' };
      const flagged: RouteHas = { type: 'header', key: 'x-flag' };
      const matchers = [
        { sourceRegex: '^/a$', has: [admin, flagged] },
        { sourceRegex: '^/b$', missing: [flagged, admin] },
        { sourceRegex: '^/c$', has: [flagged] },
      ];

      expect(withCookiesRead(matchers, withCookie('role=admin'))).toBe(matchers);
      expect(withCookiesRead(matchers, NO_HEADERS)).toBe(matchers);
      expect(withCookiesRead(matchers, withCookie('role=admin; role=user'))).toStrictEqual([
        { sourceRegex: '^/a$', has: [flagged] },
        { sourceRegex: '^/b$', missing: [flagged] },
        { sourceRegex: '^/c$', has: [flagged] },
      ]);
      expect(withCookiesRead(matchers, withCookie('role=admin; role=admin'))).toStrictEqual([
        { sourceRegex: '^/a$', has: [flagged] },
        { sourceRegex: '^/c$', has: [flagged] },
      ]);
      expect(withCookiesRead(matchers, withCookie('role=user; role='))).toStrictEqual([
        { sourceRegex: '^/b$', missing: [flagged] },
        { sourceRegex: '^/c$', has: [flagged] },
      ]);
    });

    it('reads a header, a cookie and the host as a rule does', () => {
      const conditions: RouteHas[] = [
        { type: 'header', key: 'x-role', value: 'admin' },
        { type: 'cookie', key: 'role', value: '^admin$' },
        { type: 'host', value: String.raw`app\.example\.test` },
      ];
      const headers = new Headers({ 'x-role': 'admin', cookie: 'role=admin' });

      for (const condition of conditions) {
        for (const given of [headers, NO_HEADERS]) {
          const rule = { has: [condition] };
          const lacking = { missing: [condition] };

          expect(matcherConditionsHold(rule, url, given, 'next')).toBe(
            conditionsHold(rule, url, given, 'next'),
          );
          expect(matcherConditionsHold(lacking, url, given, 'next')).toBe(
            conditionsHold(lacking, url, given, 'next'),
          );
        }
      }
    });

    it('parses no query of a request that has none', () => {
      const bare = askedWith('');
      const parsed = vi.spyOn(bare, 'searchParams', 'get');

      expect(
        matcherConditionsHold({ has: [named], missing: [open] }, bare, NO_HEADERS, 'next'),
      ).toBe(false);
      expect(parsed).not.toHaveBeenCalled();
    });
  });

  /** As `@next/routing` reads it for the same rule, in the application's own Function. */
  it('reads a repeated query key by its first value for every other rule', () => {
    const named: RouteHas = { type: 'query', key: 'resource', value: 'private' };
    const first = askedWith('?resource=private&resource=public');
    const last = askedWith('?resource=public&resource=private');

    expect(conditionsHold({ has: [named] }, first, NO_HEADERS, 'next')).toBe(true);
    expect(conditionsHold({ has: [named] }, last, NO_HEADERS, 'next')).toBe(false);
    expect(conditionsHold({ missing: [named] }, first, NO_HEADERS, 'next')).toBe(false);
    expect(conditionsHold({ missing: [named] }, last, NO_HEADERS, 'next')).toBe(true);
  });

  /**
   * The substring attempt a bypass list is read with is the expensive one — it is tried from every
   * position, where the whole-value one is tried from a single one — so it is the half that is
   * bounded. A rule makes no such attempt, and is answered as Next.js answers it however long the
   * value.
   */
  describe('a value longer than the substring attempt is made against', () => {
    const asked = new URL('https://app.example.test/page');
    const long = 'a'.repeat(4097);

    it('still matches a pattern that matches the whole value', () => {
      const bearer: RouteHas = { type: 'header', key: 'authorization', value: 'Bearer .*' };
      const headers = new Headers({ authorization: `Bearer ${long}` });

      expect(conditionsHold({ has: [bearer] }, asked, headers, 'next')).toBe(true);
      expect(conditionsHold({ missing: [bearer] }, asked, headers, 'next')).toBe(false);
    });

    it('still bypasses the cache for a bypass list that names it', () => {
      const bypass: RouteHas[] = [
        { type: 'header', key: 'content-type', value: 'multipart/form-data;.*' },
      ];
      const oversized = new Headers({ 'content-type': `multipart/form-data; boundary=${long}` });

      expect(anyConditionHolds(bypass, asked, oversized)).toBe(true);
    });

    it('still satisfies a `missing` the value does not match, so the rule applies', () => {
      const trusted: RouteHas = { type: 'header', key: 'x-skip', value: '^trusted$' };

      expect(
        conditionsHold({ missing: [trusted] }, asked, new Headers({ 'x-skip': long }), 'next'),
      ).toBe(true);
      expect(
        conditionsHold({ missing: [trusted] }, asked, new Headers({ 'x-skip': 'trusted' }), 'next'),
      ).toBe(false);
    });

    /** What is given up, and all of it: a pattern that matches only within such a value. */
    it('does not look for a pattern inside it', () => {
      const inside: RouteHas = { type: 'header', key: 'x-flag', value: 'needle' };

      expect(anyConditionHolds([inside], asked, new Headers({ 'x-flag': 'a needle' }))).toBe(true);
      expect(anyConditionHolds([inside], asked, new Headers({ 'x-flag': `${long}needle` }))).toBe(
        false,
      );
    });
  });
});

/**
 * A request carrying one of the client router's own headers is never answered with a document, so
 * a rule that requires one never holds for a document — whatever it asks of the value, however it
 * spells the name. Anything else is a condition a document request may meet.
 */
describe('conditions a document may meet', () => {
  it.each(ROUTER_REQUEST_HEADERS)('never meets a rule that requires %s', (name) => {
    expect(mayHoldForDocument({ has: [{ type: 'header', key: name }] })).toBe(false);
    expect(mayHoldForDocument({ has: [{ type: 'header', key: name.toUpperCase() }] })).toBe(false);
    expect(
      mayHoldForDocument({
        has: [
          { type: 'cookie', key: 'beta' },
          { type: 'header', key: name, value: '1' },
        ],
      }),
    ).toBe(false);
  });

  it('may meet any other rule, a `missing` of the same headers included', () => {
    expect(mayHoldForDocument({})).toBe(true);
    expect(mayHoldForDocument({ has: [{ type: 'header', key: 'x-beta' }] })).toBe(true);
    expect(mayHoldForDocument({ has: [{ type: 'header', key: 'next-url' }] })).toBe(true);
    expect(mayHoldForDocument({ has: [{ type: 'query', key: 'rsc' }] })).toBe(true);
    expect(mayHoldForDocument({ has: [{ type: 'cookie', key: 'rsc' }] })).toBe(true);
    expect(mayHoldForDocument({ missing: [{ type: 'header', key: 'rsc' }] })).toBe(true);
  });
});

/** A manifest whose application's `htmlLimitedBots` is `pattern`; `undefined` records none. */
function manifestUnder(pattern: string | undefined) {
  const observedAt = '2026-09-15T00:00:00.000Z';
  return buildProjectManifest({
    projectId: 'p',
    runId: 'r',
    generatedAt: observedAt,
    originHost: 'app.example.test',
    deployment: { assetSetHash: 'h', observedAt },
    routes: [],
    app: { deploymentId: 'dpl_1', scriptName: 'app' },
    ...(pattern !== undefined && { htmlLimitedBots: pattern }),
  });
}

/**
 * A manifest made before the list was recorded, whose one route carries the crawler condition
 * `next build` wrote from `pattern`: what such a manifest's list is read off.
 */
function recordingNone(pattern: string) {
  const observedAt = '2026-09-15T00:00:00.000Z';
  return buildProjectManifest({
    projectId: 'p',
    runId: 'r',
    generatedAt: observedAt,
    originHost: 'app.example.test',
    deployment: { assetSetHash: 'h', observedAt },
    routes: [
      {
        pathname: '/docs',
        status: 200,
        shell: {
          sha256: 'a'.repeat(64),
          byteLength: 10,
          contentType: 'text/html',
          encoding: 'identity',
        },
        headers: {},
        bypassFor: [{ type: 'header', key: 'user-agent', value: pattern }],
      },
    ],
    app: { deploymentId: 'dpl_1', scriptName: 'app' },
  });
}

/** Next.js's own list, as `next build` writes it into a route where the application names none. */
const NEXT_LIST = String.raw`[\w-]+-Google|Google-[\w-]+|Chrome-Lighthouse|Slurp|DuckDuckBot|baiduspider|yandex|sogou|bitlybot|tumblr|vkShare|quora link preview|redditbot|ia_archiver|Bingbot|BingPreview|applebot|facebookexternalhit|facebookcatalog|Twitterbot|LinkedInBot|Slackbot|Discordbot|WhatsApp|SkypeUriPreview|Yeti|googleweblight`;

function agent(userAgent: string): Headers {
  return new Headers({ 'user-agent': userAgent });
}

/** A route whose `bypassFor` is the user-agent condition `next build` writes, and nothing else. */
function crawlerCondition(
  pattern: string,
  delivery?: 'resume' | 'complete',
): Parameters<typeof bypassForHolds>[0] {
  return {
    bypassFor: [{ type: 'header', key: 'user-agent', value: pattern }],
    ...(delivery !== undefined && { cache: { entryId: 'e', kind: 'app-page', delivery } }),
  };
}

/** The edge and the Function read the same conditions, each with a judge of the list of its own. */
describe('a prerender’s bypassFor, by whoever judges the list', () => {
  const wrapped = `.*(?:${NEXT_LIST}).*`;

  it.each([NEXT_LIST, wrapped])('asks them the condition written from the list: %.20s', (value) => {
    const conditions = crawlerCondition(value).bypassFor ?? [];

    for (const named of [true, false]) {
      const names = vi.fn<ListReading['names']>(() => named);
      const reading = { htmlLimitedBots: NEXT_LIST, names };

      expect(anyBypassHolds(conditions, url, agent('Bingbot/2.0'), reading)).toBe(named);
      expect(names).toHaveBeenCalledExactlyOnceWith(NEXT_LIST);
    }
  });

  it('asks them the list the condition was written from where none is recorded', () => {
    const names = vi.fn<ListReading['names']>(() => true);
    const conditions = crawlerCondition('.*(?:MyBot).*').bypassFor ?? [];

    expect(
      anyBypassHolds(conditions, url, agent('mybot/1.0'), { htmlLimitedBots: undefined, names }),
    ).toBe(true);
    expect(names).toHaveBeenCalledExactlyOnceWith('MyBot');
  });

  it('runs the condition as it is written where they leave it to that', () => {
    const conditions = crawlerCondition(wrapped).bypassFor ?? [];
    const reading: ListReading = {
      htmlLimitedBots: NEXT_LIST,
      names: vi.fn<ListReading['names']>(),
    };

    expect(anyBypassHolds(conditions, url, agent('Bingbot/2.0'), reading)).toBe(true);
    expect(anyBypassHolds(conditions, url, agent('bingbot/2.0'), reading)).toBe(false);
  });

  it('asks them no other condition, which is run by case', () => {
    const names = vi.fn<ListReading['names']>(() => true);
    const reading = { htmlLimitedBots: NEXT_LIST, names };
    const conditions: RouteHas[] = [
      ...bypassFor,
      { type: 'header', key: 'user-agent', value: 'PreviewBot' },
    ];

    expect(anyBypassHolds(conditions, url, agent('PreviewBot/1.0'), reading)).toBe(true);
    expect(anyBypassHolds(conditions, url, agent('previewbot/1.0'), reading)).toBe(false);
    expect(anyBypassHolds(conditions, url, new Headers({ 'next-action': 'abc' }), reading)).toBe(
      true,
    );
    expect(names).not.toHaveBeenCalled();
  });
});

describe('a prerender’s bypassFor, as the edge judges it', () => {
  /**
   * The condition `next build` writes from the list is asked of the judge the classification asks,
   * which is case-insensitive, as Next.js tests the list, where the router's reading is not.
   */
  it('judges the condition Next.js writes from the list by the list', () => {
    for (const pattern of [undefined, '']) {
      const manifest = manifestUnder(pattern);

      expect(
        bypassForHolds(crawlerCondition(NEXT_LIST), url, agent('twitterbot/1.0'), manifest),
      ).toBe(true);
      expect(
        anyConditionHolds(
          crawlerCondition(NEXT_LIST).bypassFor ?? [],
          url,
          agent('twitterbot/1.0'),
        ),
      ).toBe(false);
      expect(bypassForHolds(crawlerCondition(NEXT_LIST), url, agent('Mozilla/5.0'), manifest)).toBe(
        false,
      );
    }
    const own = manifestUnder('MyBot');

    expect(bypassForHolds(crawlerCondition('MyBot'), url, agent('mybot/1.0'), own)).toBe(true);
    expect(bypassForHolds(crawlerCondition('MyBot'), url, agent('Twitterbot/1.0'), own)).toBe(
      false,
    );
  });

  /**
   * Next.js 16.5 spells its own list without the `+` of its Google patterns (`html-bots.js`), and
   * writes that into the condition and the config: judged as the list all the same, uncompiled, so
   * a long agent is judged rather than passed on — under an empty list, which names Next.js's own,
   * under the list recorded, and read off the condition of a manifest that records none.
   */
  it('judges the condition Next.js 16.5 writes from its own list by the list', () => {
    const list = NEXT_LIST.replace(
      String.raw`[\w-]+-Google|Google-[\w-]+`,
      String.raw`[\w-]-Google|Google-[\w-]`,
    );
    const written = `.*(?:${list}).*`;
    const long = `Mozilla/5.0 ${'x'.repeat(600)}`;

    expect(list).not.toBe(NEXT_LIST);

    for (const manifest of [manifestUnder(''), manifestUnder(list), recordingNone(written)]) {
      const named = bypassForHolds(
        crawlerCondition(written),
        url,
        agent('twitterbot/1.0'),
        manifest,
      );

      expect(named).toBe(true);
      expect(bypassForHolds(crawlerCondition(written), url, agent(long), manifest)).toBe(false);
      expect(passesOnEveryAgent(crawlerCondition(written), manifest)).toBe(false);
    }
  });

  /**
   * A list the edge will not run is run in neither place, and any agent may be one it names: a
   * shell resumed for such a visitor would be resumed with the blocking metadata tree. Every agent
   * is passed on, the one Next.js would stream to with that list included — a render the Worker
   * does for nothing, taken knowingly over a page whose metadata never arrives. A request that
   * names no agent is streamed to, as Next.js streams to it.
   */
  it('names every agent in the condition under a list the edge will not run', () => {
    const refused = '(?:MyBot|Crawler+)+';
    const grouped = manifestUnder(refused);

    for (const userAgent of ['MyBot/1.0', 'Twitterbot/1.0', 'Mozilla/5.0 Chrome/140']) {
      expect(bypassForHolds(crawlerCondition(refused), url, agent(userAgent), grouped)).toBe(true);
    }

    expect(bypassForHolds(crawlerCondition(refused), url, new Headers(), grouped)).toBe(false);
  });

  /** A list simplified to one the edge runs is run in the condition as in the classification. */
  it('runs a simplified list in the condition, naming whom the list as written names', () => {
    const simplified = manifestUnder('.*(bot|crawler).*');

    expect(
      bypassForHolds(crawlerCondition('.*(bot|crawler).*'), url, agent('SomeBot/1.0'), simplified),
    ).toBe(true);
    expect(
      bypassForHolds(
        crawlerCondition('.*(bot|crawler).*'),
        url,
        agent('Mozilla/5.0 Chrome/140'),
        simplified,
      ),
    ).toBe(false);
  });

  /**
   * Of a page the build finished the condition is not asked: what Next.js renders for the visitor
   * is the finished document. The rest of its `bypassFor` still is.
   */
  it('does not ask the condition of a page the build finished', () => {
    const own = manifestUnder('MyBot');
    const refused = '(?:MyBot|Crawler+)+';
    const grouped = manifestUnder(refused);

    expect(
      bypassForHolds(crawlerCondition('MyBot', 'complete'), url, agent('MyBot/1.0'), own),
    ).toBe(false);
    expect(
      bypassForHolds(crawlerCondition(refused, 'complete'), url, agent('MyBot/1.0'), grouped),
    ).toBe(false);
    expect(bypassForHolds(crawlerCondition('MyBot', 'resume'), url, agent('MyBot/1.0'), own)).toBe(
      true,
    );

    const finished: Parameters<typeof bypassForHolds>[0] = {
      bypassFor,
      cache: { entryId: 'e', kind: 'app-page', delivery: 'complete' },
    };

    expect(bypassForHolds(finished, url, new Headers({ 'next-action': 'abc' }), own)).toBe(true);
  });

  /**
   * A manifest made before the list was recorded still carries the condition `next build` wrote
   * from it: judged as the list, by its own pattern — case-insensitively, and naming every agent
   * where the pattern will not run — as a manifest that records it would be.
   */
  it('judges the crawler condition of a manifest that records no list by its own pattern', () => {
    const unrecorded = recordingNone('MyBot');
    const refused = 'MyBot|a.*.*.*.*!';

    expect(bypassForHolds(crawlerCondition('MyBot'), url, agent('mybot/1.0'), unrecorded)).toBe(
      true,
    );
    expect(
      bypassForHolds(crawlerCondition('MyBot'), url, agent('Mozilla/5.0 Chrome/140'), unrecorded),
    ).toBe(false);
    expect(
      bypassForHolds(
        crawlerCondition(refused),
        url,
        agent('Mozilla/5.0 Chrome/140'),
        recordingNone(refused),
      ),
    ).toBe(true);
    expect(
      bypassForHolds(crawlerCondition('MyBot', 'complete'), url, agent('mybot/1.0'), unrecorded),
    ).toBe(false);
    expect(bypassForHolds(crawlerCondition('MyBot'), url, new Headers(), unrecorded)).toBe(false);
  });

  /**
   * Next.js 16.4 writes the condition wrapped to be found anywhere in the agent
   * (`.*(?:pattern).*`), as its route matchers anchor a header's value. Wrapped, it is still the
   * list: judged as the list is, never run as written — case-insensitively, naming every agent where
   * the list will not run, and not asked of a page the build finished.
   */
  it('judges the list condition Next.js 16.4 writes wrapped as the list', () => {
    const own = manifestUnder('MyBot');
    const refusedList = 'MyBot|a.*.*.*.*!';

    expect(bypassForHolds(crawlerCondition('.*(?:MyBot).*'), url, agent('mybot/1.0'), own)).toBe(
      true,
    );
    expect(
      bypassForHolds(crawlerCondition('.*(?:MyBot).*'), url, agent('Mozilla/5.0 Chrome/140'), own),
    ).toBe(false);
    expect(
      bypassForHolds(
        crawlerCondition(`.*(?:${refusedList}).*`),
        url,
        agent('Mozilla/5.0 Chrome/140'),
        manifestUnder(refusedList),
      ),
    ).toBe(true);
    expect(
      bypassForHolds(crawlerCondition('.*(?:MyBot).*', 'complete'), url, agent('mybot/1.0'), own),
    ).toBe(false);
    expect(
      bypassForHolds(
        crawlerCondition('.*(?:MyBot).*'),
        url,
        agent('mybot/1.0'),
        recordingNone('.*(?:MyBot).*'),
      ),
    ).toBe(true);
  });

  /**
   * Next.js 16.3 writes the application's list as it is, and a list may have the wrapper's own shape.
   * Written as it is, the condition is still the list the manifest records: judged as the list, and
   * not asked of a page the build finished — never stripped of a wrapper Next.js did not put on it,
   * taken for another pattern, and run as written.
   */
  it('judges a list of the wrapper’s own shape that Next.js 16.3 writes as it is as the list', () => {
    const shaped = '.*(?:MyBot).*';
    const own = manifestUnder(shaped);

    expect(bypassForHolds(crawlerCondition(shaped), url, agent('mybot/1.0'), own)).toBe(true);
    expect(
      bypassForHolds(crawlerCondition(shaped), url, agent('Mozilla/5.0 Chrome/140'), own),
    ).toBe(false);
    expect(bypassForHolds(crawlerCondition(shaped, 'complete'), url, agent('MyBot/1.0'), own)).toBe(
      false,
    );
  });

  /**
   * Every agent is passed on only where the list names every agent there is: one the edge will not
   * run, or one an alternative of which says nothing (`.*`). A list that names many agents, every
   * browser a run might try among them, still leaves some agent the shell.
   */
  it('knows a list that passes every agent on from one that names many', () => {
    const many = 'my-prover|Windows|iPhone|Linux|Macintosh';

    expect(passesOnEveryAgent(crawlerCondition('.*'), manifestUnder('.*'))).toBe(true);
    expect(passesOnEveryAgent(crawlerCondition('MyBot|.*'), manifestUnder('MyBot|.*'))).toBe(true);
    expect(
      passesOnEveryAgent(crawlerCondition('MyBot|a.*.*.*.*!'), manifestUnder('MyBot|a.*.*.*.*!')),
    ).toBe(true);
    expect(passesOnEveryAgent(crawlerCondition(many), manifestUnder(many))).toBe(false);
    expect(passesOnEveryAgent(crawlerCondition(NEXT_LIST), recordingNone(NEXT_LIST))).toBe(false);
    expect(passesOnEveryAgent(crawlerCondition('.*'), recordingNone('.*'))).toBe(true);
    expect(passesOnEveryAgent(crawlerCondition('.*', 'complete'), manifestUnder('.*'))).toBe(false);
  });

  /**
   * A list may name every agent and simplify to something all the same: an alternative that matches
   * while taking nothing (`a*`, `^`, `$`, `^.*$`), or one character, which every agent has (`.+`).
   * Such a list passes every agent on as surely as `.*`, and is told for one; one that takes more,
   * or holds the match to the whole agent, names some agents only.
   */
  it('knows a list that names every agent though it simplifies to something', () => {
    const agents = [
      'a',
      '-',
      'Mozilla/5.0 Chrome/141',
      'Twitterbot/1.0',
      `Mozilla/5.0 ${'x'.repeat(600)}`,
    ];
    const all = ['a*', 'x?|MyBot', '^', '$', '^.*$', '.*$', '.+', '^.+$', '^a*.', '.b*$'];
    const some: [pattern: string, unnamed: string][] = [
      ['^$', 'a'],
      ['^.$', 'ab'],
      ['..', 'a'],
      ['^a*$', 'b'],
      ['$.', 'a'],
      ['.^', 'a'],
      [String.raw`\b`, '-'],
      ['a', 'b'],
    ];

    for (const pattern of all) {
      const manifest = manifestUnder(pattern);

      expect([pattern, passesOnEveryAgent(crawlerCondition(pattern), manifest)]).toStrictEqual([
        pattern,
        true,
      ]);

      for (const userAgent of agents) {
        expect([pattern, userAgent, wantsBlockingMetadata(userAgent, manifest)]).toStrictEqual([
          pattern,
          userAgent,
          true,
        ]);
      }
    }
    for (const [pattern, unnamed] of some) {
      const manifest = manifestUnder(pattern);

      expect([pattern, passesOnEveryAgent(crawlerCondition(pattern), manifest)]).toStrictEqual([
        pattern,
        false,
      ]);
      expect([pattern, wantsBlockingMetadata(unnamed, manifest)]).toStrictEqual([pattern, false]);
    }
  });

  /** Only that one condition: any other is read as Next.js's router reads it. */
  it('reads every other condition as the router does', () => {
    const manifest = manifestUnder('MyBot');

    expect(
      bypassForHolds({ bypassFor }, url, new Headers({ 'next-action': 'abc' }), manifest),
    ).toBe(true);
    expect(bypassForHolds(crawlerCondition('Special'), url, agent('Special/1.0'), manifest)).toBe(
      true,
    );
    expect(bypassForHolds(crawlerCondition('Special'), url, agent('special/1.0'), manifest)).toBe(
      false,
    );
    expect(
      bypassForHolds(crawlerCondition(NEXT_LIST), url, agent('twitterbot/1.0'), manifest),
    ).toBe(false);
    expect(bypassForHolds({}, url, agent('MyBot/1.0'), manifest)).toBe(false);
  });
});
