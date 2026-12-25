import { resolveRoutes, type Route } from '@next/routing';
import { normalizeRepeatedSlashes } from 'next/dist/shared/lib/utils.js';
import { describe, expect, it } from 'vitest';

import { markedLocations, withLocationSettled } from '../src/redirect-locations.ts';
import { withRequestQueryPassed } from '../src/redirect-query.ts';

/**
 * A redirect to a path of the application, with the router running for real: whatever the rule was
 * filled in with, the client is sent to a path of the application, spelled as Next.js spells it
 * (`normalizeRepeatedSlashes`).
 */

const ORIGIN = 'https://app.test';

/** Where a request is sent by one rule. */
async function sent(route: Route, asked: string, headers = new Headers()): Promise<string | null> {
  const url = new URL(asked, ORIGIN);
  const routed = await resolveRoutes({
    url,
    buildId: 'build',
    basePath: '',
    headers,
    requestBody: new ReadableStream(),
    pathnames: [],
    routes: {
      beforeMiddleware: markedLocations([route]),
      middlewareMatchers: [],
      beforeFiles: [],
      afterFiles: [],
      dynamicRoutes: [],
      onMatch: [],
      fallback: [],
    },
    invokeMiddleware: () => Promise.resolve({}),
  });
  const settled = withRequestQueryPassed(withLocationSettled(routed, false), url, false);
  const answered = settled.resolvedHeaders ?? new Headers();

  // Nothing of the platform's is sent.
  expect([...answered.keys()]).toStrictEqual(['location']);

  return answered.get('location');
}

function redirect(location: string, more: Partial<Route> = {}): Route {
  return { sourceRegex: '^/go(?:/)?$', headers: { Location: location }, status: 307, ...more };
}

describe('a redirect to a path of the application', () => {
  it.each([
    ['/other.example', '/other.example'],
    ['//other.example/a', '/other.example/a'],
    [String.raw`\other.example`, '/other.example'],
    [String.raw`/\other.example/a`, '/other.example/a'],
    ['a', '/a'],
    ['a//b', '/a/b'],
  ])('is held to the path by what a condition matched (%s)', async (next, expected) => {
    const rule = redirect('/$next', { has: [{ type: 'header', key: 'next' }] });
    const headers = new Headers({ next });

    await expect(sent(rule, '/go', headers)).resolves.toBe(expected);
    await expect(sent(rule, '/go?x=1', headers)).resolves.toBe(`${expected}?x=1`);

    expect(normalizeRepeatedSlashes(`/${next}`)).toBe(expected);
  });

  it('is held to the path where what its source captured is empty', async () => {
    const rule = redirect('/$1/$2', { sourceRegex: '^/go/([^/]*)then/(.*)$' });

    await expect(sent(rule, '/go/then/other.example')).resolves.toBe('/other.example');
    await expect(sent(rule, '/go/then/other.example/a?x=1')).resolves.toBe('/other.example/a?x=1');
  });

  it('escapes what a condition matched that a header cannot carry', async () => {
    const rule = redirect('/$next', { has: [{ type: 'query', key: 'next' }] });

    await expect(sent(rule, '/go?next=caf%C3%A9')).resolves.toBe('/caf%C3%A9?next=caf%C3%A9');
  });

  it.each([
    ['https://other.example/a?b=//c', '/go', 'https://other.example/a?b=//c'],
    ['https://other.example//a', '/go?x=1', 'https://other.example/a?x=1'],
    ['/a?b=//c', '/go', '/a?b=//c'],
    ['/a#//c', '/go?x=1', '/a?x=1#//c'],
  ])('leaves a host, a query and a fragment as written (%s)', async (location, asked, expected) => {
    await expect(sent(redirect(location), asked)).resolves.toBe(expected);
  });

  it('leaves where a middleware sent the client as the middleware said it', () => {
    const routed = { status: 307, resolvedHeaders: new Headers({ location: '//other.example' }) };

    expect(withLocationSettled(routed, true).resolvedHeaders?.get('location')).toBe(
      '//other.example',
    );
  });
});
