import type { RouteHas } from '@stayingupwind/core/bundle';
import {
  buildProjectManifest,
  headerRulesFor,
  type HeaderRule,
  type ProjectManifest,
  type StaticFileEntry,
} from '@stayingupwind/core/manifest';
import { NAVIGATION_REQUEST_HEADERS } from '@stayingupwind/core/request';
import { describe, expect, it } from 'vitest';

import type { CheckedStack } from '../src/answers.ts';
import { carryingEach } from '../src/escaping.ts';
import { requestsForRules } from '../src/rule-witnesses.ts';

const URL_OF_DOCUMENT = new URL('https://site.example/about');
const AT = '2026-10-21T00:00:00.000Z';
const SHA = 'a'.repeat(64);
const MANIFEST = buildProjectManifest({
  projectId: 'site',
  runId: 'run',
  generatedAt: AT,
  originHost: URL_OF_DOCUMENT.hostname,
  deployment: { assetSetHash: SHA, observedAt: AT },
  app: { deploymentId: 'dpl_site', scriptName: 'app' },
  routes: [],
});

function ruleFor(condition: RouteHas): HeaderRule {
  return { sourceRegex: '^/about$', has: [condition], headers: { 'x-witness': 'selected' } };
}

function carried(condition: RouteHas) {
  const made = carryingEach(NAVIGATION_REQUEST_HEADERS, URL_OF_DOCUMENT, [condition]);
  if (made === undefined) throw new Error('no witness for a valid identity escape');
  return made;
}

/** Rule witness generation reads the manifest, not transport or a running Worker. */
function stackFor(rule: HeaderRule): CheckedStack {
  return { manifest: { ...MANIFEST, headerRules: [rule] } } as CheckedStack;
}

const CONDITIONS: readonly RouteHas[] = [
  { type: 'header', key: 'x-release', value: String.raw`release\-candidate` },
  { type: 'cookie', key: 'release', value: String.raw`release\-candidate` },
  { type: 'query', key: 'release', value: String.raw`release\-candidate` },
  // As Next.js's documentation names a group of a condition's, for a header's value to refer to.
  { type: 'query', key: 'release', value: String.raw`(?<release>release\-candidate)` },
];

describe('condition witnesses preserve the shared routing contract', () => {
  it.each(CONDITIONS)('selects the actual $type rule with an identity escape', (condition) => {
    const made = carried(condition);
    const rule = ruleFor(condition);
    const selected = headerRulesFor(
      { ...MANIFEST, headerRules: [rule] },
      made.url,
      new Headers(made.headers),
    );

    expect(made.carried).toContain('release-candidate');
    expect(selected.headers['x-witness']).toBe('selected');
  });

  it.each(['Range', 'Service-Worker', 'X-Deployment-Id'])(
    'does not synthesize %s to select a different request class',
    (key) => {
      const rule = ruleFor({ type: 'header', key, value: '1' });
      const result = requestsForRules(stackFor(rule), URL_OF_DOCUMENT, NAVIGATION_REQUEST_HEADERS, [
        rule,
      ]);

      expect(result.requests).toStrictEqual([]);
      expect(result.unproved).toBeUndefined();
    },
  );

  it('still makes an applicable ordinary header rule select its own response', () => {
    const rule = ruleFor({ type: 'header', key: 'x-feature', value: '^blue$' });
    const stack = stackFor(rule);
    const result = requestsForRules(stack, URL_OF_DOCUMENT, NAVIGATION_REQUEST_HEADERS, [rule]);
    const request = result.requests[0];

    expect(result.unproved).toBeUndefined();
    expect(result.requests).toHaveLength(1);
    expect(request?.headers['x-feature']).toBe('blue');
    expect(
      headerRulesFor(stack.manifest, URL_OF_DOCUMENT, new Headers(request?.headers)).headers[
        'x-witness'
      ],
    ).toBe('selected');
  });

  it('does not try to remove the Via header routing always supplies', () => {
    const rule: HeaderRule = {
      sourceRegex: '^/about$',
      missing: [{ type: 'header', key: 'via' }],
      headers: { 'x-witness': 'selected' },
    };
    const result = requestsForRules(stackFor(rule), URL_OF_DOCUMENT, NAVIGATION_REQUEST_HEADERS, [
      rule,
    ]);

    expect(result.requests).toStrictEqual([]);
    expect(result.unproved).toBeUndefined();
  });

  it('does not invent a Via value the routing view always overwrites', () => {
    const rule = ruleFor({ type: 'header', key: 'via', value: '^never$' });
    const result = requestsForRules(stackFor(rule), URL_OF_DOCUMENT, NAVIGATION_REQUEST_HEADERS, [
      rule,
    ]);

    expect(result.requests).toStrictEqual([]);
    expect(result.unproved).toBeUndefined();
  });
});

/** Rules that set one header on a page, each for a request its `asked` holds for. */
function rulesOver(...each: readonly (Pick<HeaderRule, 'has' | 'missing'> & { as: string })[]) {
  return each.map(({ as, ...asked }): HeaderRule => {
    const headers = { 'X-Witness': as };
    return { sourceRegex: '^/about$', ...asked, headers };
  });
}

/** What each request made for `rules` sets on the page, and what of them no request proves. */
function witnessesOf(rules: HeaderRule[]) {
  const stack = { manifest: { ...MANIFEST, headerRules: rules } } as CheckedStack;
  const { requests, unproved } = requestsForRules(
    stack,
    URL_OF_DOCUMENT,
    NAVIGATION_REQUEST_HEADERS,
    rules,
  );
  const shown = requests.map(({ url, headers, what }) => {
    const set = headerRulesFor(stack.manifest, url, new Headers(headers)).headers;
    return `${what}: ${String(set['x-witness'])}`;
  });
  return { shown, unproved };
}

// The later of two rules that set one header wins, so a request both select shows the later alone.
describe('rules that set one header for requests either may hold for', () => {
  it('asks for each by a value the other does not hold for', () => {
    const rules = rulesOver(
      { has: [{ type: 'header', key: 'x-mode', value: 'dark|dim' }], as: 'either' },
      { has: [{ type: 'header', key: 'x-mode', value: 'dark' }], as: 'dark' },
    );

    expect(witnessesOf(rules)).toStrictEqual({
      shown: ['x-mode: dim: either', 'x-mode: dark: dark'],
      unproved: undefined,
    });
  });

  it('asks for one past another that holds for what a request lacks', () => {
    const rules = rulesOver(
      { has: [{ type: 'header', key: 'x-add-header' }], as: 'added' },
      { missing: [{ type: 'header', key: 'x-no-header' }], as: 'lacking' },
      { has: [{ type: 'cookie', key: 'authorized', value: 'yes|true' }], as: 'authorized' },
    );

    // An ordinary request lacks the second's header, and is judged by it.
    expect(witnessesOf(rules)).toStrictEqual({
      shown: ['x-add-header: 1, x-no-header: 1: added', 'the cookie authorized=true: authorized'],
      unproved: undefined,
    });
  });

  it('says that one is not proved where each request it finds for it is set over', () => {
    const rules = rulesOver(
      { has: [{ type: 'header', key: 'x-mode', value: '[a-z]+' }], as: 'any' },
      { has: [{ type: 'header', key: 'x-mode', value: 'a' }], as: 'a' },
    );

    expect(witnessesOf(rules)).toStrictEqual({
      shown: ['x-mode: true: any', 'x-mode: a: a'],
      unproved: undefined,
    });

    const narrow = rulesOver(
      { has: [{ type: 'header', key: 'x-mode', value: '[a-c]' }], as: 'any' },
      { has: [{ type: 'header', key: 'x-mode', value: 'a' }], as: 'a' },
    );

    expect(witnessesOf(narrow)).toStrictEqual({
      shown: ['x-mode: a: a', 'x-mode: a: a'],
      unproved: [
        'a conditioned header rule applies to this path (the header x-mode as [a-c]), but each request the check finds selecting it selects another that sets the same headers: no request proves it',
      ],
    });
  });

  it('says nothing of one every request of which another sets the header of', () => {
    const rules = rulesOver(
      {
        has: [
          { type: 'header', key: 'x-mode', value: 'dark' },
          { type: 'query', key: 'preview' },
        ],
        as: 'previewed',
      },
      { has: [{ type: 'header', key: 'X-Mode', value: 'dark' }], as: 'dark' },
    );

    expect(witnessesOf(rules)).toStrictEqual({
      shown: ['x-mode: dark, ?preview=1: dark', 'x-mode: dark: dark'],
      unproved: undefined,
    });
  });

  it('goes on past one it finds no request for, naming what it asks for', () => {
    const rules = rulesOver(
      {
        has: [{ type: 'cookie', key: 'tier', value: '[0-9]{4}' }],
        missing: [{ type: 'query', key: 'preview' }],
        as: 'tiered',
      },
      { has: [{ type: 'header', key: 'x-mode', value: 'dark' }], as: 'dark' },
    );

    expect(witnessesOf(rules)).toStrictEqual({
      shown: ['x-mode: dark: dark'],
      unproved: [
        'a conditioned header rule applies to this path (the cookie tier as [0-9]{4}, without the query parameter preview), but the check finds no request selecting it: no request proves it',
      ],
    });
  });
});

const URL_OF_FILE = new URL('https://site.example/a.txt');

/** A file's type set over `foo` and `bar` by its deployment header, and over `foo` again after. */
const DEPLOYMENT_TYPED: readonly HeaderRule[] = [
  {
    sourceRegex: '^/a[.]txt$',
    has: [{ type: 'header', key: 'x-deployment-id', value: 'foo|bar' }],
    headers: { 'content-type': 'image/png' },
  },
  {
    sourceRegex: '^/a[.]txt$',
    has: [{ type: 'header', key: 'x-deployment-id', value: 'foo' }],
    headers: { 'content-type': 'image/gif' },
  },
];

/** A stack whose manifest ships `/a.txt`, which a request for is a file's, under `rules`. */
function fileStackFor(rules: readonly HeaderRule[]): CheckedStack {
  const file: StaticFileEntry = {
    sha256: SHA,
    byteLength: 1,
    contentType: 'text/plain',
    immutable: false,
  };
  const manifest: ProjectManifest = {
    ...MANIFEST,
    staticFiles: { '/a.txt': file },
    headerRules: [...rules],
  };
  return { manifest } as CheckedStack;
}

// A file's request carries any deployment header, which a document's cannot (greptile).
describe('overlapping rules read as the class of request that selects them', () => {
  it("asks for each of a file's rules over one deployment header by a value that shows it", () => {
    const stack = fileStackFor(DEPLOYMENT_TYPED);
    const result = requestsForRules(stack, URL_OF_FILE, {}, DEPLOYMENT_TYPED);

    // `foo` selects both, and the later rule sets the type over the first one's.
    expect(result.unproved).toBeUndefined();
    expect(result.requests.map((request) => request.headers['x-deployment-id'])).toStrictEqual([
      'bar',
      'foo',
    ]);
  });

  it("asks a file for a lone rule's branch by the deployment header", () => {
    const rule = DEPLOYMENT_TYPED[0]!;
    const result = requestsForRules(fileStackFor([rule]), URL_OF_FILE, {}, [rule]);

    expect(result.unproved).toBeUndefined();
    expect(result.requests.map((request) => request.headers['x-deployment-id'])).toStrictEqual([
      'foo',
    ]);
  });

  it("leaves a document's rules over its deployment header unasked", () => {
    const stack = { manifest: { ...MANIFEST, headerRules: [...DEPLOYMENT_TYPED] } } as CheckedStack;
    const result = requestsForRules(stack, URL_OF_DOCUMENT, NAVIGATION_REQUEST_HEADERS, [
      ...DEPLOYMENT_TYPED,
    ]);

    expect(result).toStrictEqual({ requests: [] });
  });
});

// Routing reads a request as forwarding hands it on (`routedReads`), without a hop's own headers or
// the runtime's internal ones: no request carries one there, so a rule over one is fixed (greptile).
describe('rules over a header forwarding takes off', () => {
  it.each([
    'Connection',
    'Keep-Alive',
    'TE',
    'X-Real-IP',
    'X-Prerender-Revalidate',
    'x-prerender-revalidate-if-generated',
  ])('leaves a rule over %s unasked, rather than unproved', (key) => {
    const rule = ruleFor({ type: 'header', key, value: '1' });
    const result = requestsForRules(stackFor(rule), URL_OF_DOCUMENT, NAVIGATION_REQUEST_HEADERS, [
      rule,
    ]);

    expect(result).toStrictEqual({ requests: [] });
  });

  it("leaves a file's rule over Connection unasked", () => {
    const rule: HeaderRule = {
      sourceRegex: '^/a[.]txt$',
      has: [{ type: 'header', key: 'connection', value: 'close' }],
      headers: { 'content-type': 'image/png' },
    };
    const result = requestsForRules(fileStackFor([rule]), URL_OF_FILE, {}, [rule]);

    expect(result).toStrictEqual({ requests: [] });
  });

  it('does not take two rules over Connection alone for an overlap to prove', () => {
    const rules: readonly HeaderRule[] = [
      ruleFor({ type: 'header', key: 'connection', value: 'a|b' }),
      ruleFor({ type: 'header', key: 'connection', value: 'a' }),
    ];
    const stack = { manifest: { ...MANIFEST, headerRules: [...rules] } } as CheckedStack;
    const result = requestsForRules(stack, URL_OF_DOCUMENT, NAVIGATION_REQUEST_HEADERS, rules);

    expect(result).toStrictEqual({ requests: [] });
  });

  // Next.js's mark on a Server Action it forwards through the public origin is handed on, as is an
  // application's header that only begins as Next.js's on-demand revalidation ones do.
  it.each(['x-feature', 'x-action-forwarded', 'x-prerender-methods-value'])(
    'still asks for a rule over %s, a header forwarding hands on',
    (key) => {
      const rule = ruleFor({ type: 'header', key, value: '1' });
      const result = requestsForRules(stackFor(rule), URL_OF_DOCUMENT, NAVIGATION_REQUEST_HEADERS, [
        rule,
      ]);

      expect(result.unproved).toBeUndefined();
      expect(result.requests.map((request) => request.headers[key])).toStrictEqual(['1']);
    },
  );
});
