import {
  HEADER_RULES_AFTER_COOKIE_COUNT_HEADER,
  ORIGINAL_URL_HEADER,
} from '@stayingupwind/core/paas';
import { describe, expect, it } from 'vitest';

import { withRoutingHeaders, withRoutingHeadersOverProxied } from '../src/routing-headers.ts';

const HANDLED_URL = 'https://app.test/api/hello';
/** The same deletion, of a cookie under a path it names and of one under the client's. */
const AT_API = 'choice=; Path=/api; Max-Age=0';
const NO_PATH = 'choice=; Max-Age=0';

/** What a handler answered: its request, with the cookies the middleware set for it to read. */
function handedOn(
  setCookie: string,
  initURL = HANDLED_URL,
): { readonly initURL: string; readonly request: Request } {
  const headers = { 'x-middleware-set-cookie': setCookie };
  return { initURL, request: new Request(HANDLED_URL, { headers }) };
}

/**
 * The headers routing collected, laid on what the handler answered: routing's over the handler's,
 * and cookies together, the middleware's first, as Next.js's server sends them
 * (`patchSetHeaderWithCookieSupport`, `server/lib/patch-set-header.ts`).
 */
describe('the headers routing collected, laid on an answer', () => {
  it('put the middleware’s cookies ahead of the handler’s, each once', () => {
    const answer = new Response('{}', {
      headers: [
        ['set-cookie', 'hello=From API'],
        ['set-cookie', 'shared=1'],
      ],
    });
    const routed = new Headers([
      ['set-cookie', 'from-middleware=1; Path=/'],
      ['set-cookie', 'shared=1'],
    ]);

    expect(withRoutingHeaders(answer, routed).headers.getSetCookie()).toStrictEqual([
      'from-middleware=1; Path=/',
      'shared=1',
      'hello=From API',
    ]);
  });

  /** A browser keeps the last: what the handler says of a cookie, which ran after the middleware. */
  it.each([
    ['a value of its own', 'choice=own; Path=/'],
    ['a deletion', 'choice=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT'],
    ['a deletion by an age of none', 'choice=; Path=/; Max-Age=0'],
  ])('leave the handler the last word on a cookie both set: %s', (_, own) => {
    const set = 'choice=renewed; Path=/';
    const answer = new Response('{}', {
      headers: [
        ['set-cookie', own],
        ['set-cookie', 'hello=From API'],
      ],
    });
    const routed = new Headers([
      ['set-cookie', set],
      ['set-cookie', 'from-middleware=1; Path=/'],
    ]);

    expect(withRoutingHeaders(answer, routed, handedOn(set)).headers.getSetCookie()).toStrictEqual([
      set,
      'from-middleware=1; Path=/',
      own,
      'hello=From API',
    ]);
  });

  /**
   * Next.js writes the middleware's cookies back on the render's response as its own
   * (`mergeMiddlewareCookies`), and drops a `Max-Age=0` as it does: sent last, the copy would set
   * the cookie the middleware deleted.
   */
  it.each([
    ['without the deletion', 'gone=1; Path=/', 'gone=1; Path=/; Max-Age=0'],
    ['whose value Next.js encoded', 'query=a%3Ab; Path=/', 'query=a:b; Path=/; Max-Age=0'],
  ])(
    'leave out the copy Next.js wrote of a cookie the handler was handed: one %s',
    (_, own, set) => {
      const answer = new Response('{}', {
        headers: [
          ['set-cookie', own],
          ['set-cookie', 'hello=From API'],
        ],
      });
      const routed = new Headers([['set-cookie', set]]);

      expect(
        withRoutingHeaders(answer, routed, handedOn(set)).headers.getSetCookie(),
      ).toStrictEqual([set, 'hello=From API']);
      // One the handler was not handed is its own, however like a copy.
      expect(
        withRoutingHeaders(answer, routed, handedOn('other=1; Path=/')).headers.getSetCookie(),
      ).toStrictEqual([set, own, 'hello=From API']);
    },
  );

  /** Its last write stands: a cookie set, deleted and set again is set (Codex). */
  it('keep the handler’s own cookies in their order, repeats and all', () => {
    const set = 'session=active; Path=/';
    const deleted = 'session=; Path=/; Max-Age=0';
    const answer = new Response('{}', {
      headers: [
        ['set-cookie', set],
        ['set-cookie', deleted],
        ['set-cookie', set],
      ],
    });
    const routed = new Headers([['set-cookie', 'from-middleware=1; Path=/']]);

    expect(withRoutingHeaders(answer, routed).headers.getSetCookie()).toStrictEqual([
      'from-middleware=1; Path=/',
      set,
      deleted,
      set,
    ]);
  });

  /** Its copy of routing's is left out (cubic), and what it sets otherwise under that name is not. */
  it('keep the handler’s other value last, though the handler copied routing’s first', () => {
    const answer = new Response('{}', {
      headers: [
        ['set-cookie', 'theme=dark; Path=/'],
        ['set-cookie', 'theme=light; Path=/'],
      ],
    });
    const routed = new Headers([['set-cookie', 'theme=dark; Path=/']]);

    expect(withRoutingHeaders(answer, routed).headers.getSetCookie()).toStrictEqual([
      'theme=dark; Path=/',
      'theme=light; Path=/',
    ]);
  });

  /**
   * A browser keeps a cookie that names no path under the directory of what it asked for, whatever
   * path the middleware rewrote that to: only there is it a copy of one that names its path
   * (coderabbit).
   */
  it.each([
    ['another path', 'https://app.test/a/b', [AT_API, NO_PATH]],
    ['one beside it', 'https://app.test/api/other', [AT_API]],
  ])('weigh a cookie that names no path where the client asked for %s', (_, asked, sent) => {
    const routed = new Headers({ 'set-cookie': AT_API });
    const answer = new Response('{}', { headers: { 'set-cookie': NO_PATH } });
    const rewritten = new Request(HANDLED_URL, { headers: { [ORIGINAL_URL_HEADER]: asked } });

    const own = withRoutingHeaders(answer, routed, handedOn('', asked));
    const proxied = withRoutingHeadersOverProxied(rewritten, answer, routed);

    expect(own.headers.getSetCookie()).toStrictEqual(sent);
    expect(proxied.headers.getSetCookie()).toStrictEqual(sent);
  });

  /** Routing's own repeats are sent once, at the last of them, which a browser keeps (cubic). */
  it('send a cookie routing repeats once, where routing writes it last', () => {
    const answer = new Response('{}', { headers: [['set-cookie', 'hello=From API']] });
    const routed = new Headers([
      ['set-cookie', 'session=active; Path=/'],
      ['set-cookie', 'session=; Path=/; Max-Age=0'],
      ['set-cookie', 'session=active; Path=/'],
      ['set-cookie', 'from-middleware=1; Path=/'],
      ['set-cookie', 'from-middleware=1; Path=/'],
    ]);

    expect(withRoutingHeaders(answer, routed).headers.getSetCookie()).toStrictEqual([
      'session=; Path=/; Max-Age=0',
      'session=active; Path=/',
      'from-middleware=1; Path=/',
      'hello=From API',
    ]);
  });

  it('keep the block the edge takes off the end last and whole', () => {
    const answer = new Response('{}', {
      headers: [
        ['set-cookie', 'later=1; Path=/'],
        ['set-cookie', 'hello=From API'],
      ],
    });
    const routed = new Headers([
      ['set-cookie', 'from-middleware=1; Path=/'],
      ['set-cookie', 'later=1; Path=/'],
      [HEADER_RULES_AFTER_COOKIE_COUNT_HEADER, '1'],
    ]);

    const laid = withRoutingHeaders(answer, routed).headers;

    expect(laid.getSetCookie()).toStrictEqual([
      'from-middleware=1; Path=/',
      'later=1; Path=/',
      'hello=From API',
      'later=1; Path=/',
    ]);
    expect(laid.get(HEADER_RULES_AFTER_COOKIE_COUNT_HEADER)).toBe('1');
  });

  it.each(['0', '01', 'x'])('take no block off the end for a count of %j', (count) => {
    const answer = new Response('{}', { headers: [['set-cookie', 'hello=From API']] });
    const routed = new Headers([
      ['set-cookie', 'from-middleware=1; Path=/'],
      [HEADER_RULES_AFTER_COOKIE_COUNT_HEADER, count],
    ]);

    expect(withRoutingHeaders(answer, routed).headers.getSetCookie()).toStrictEqual([
      'from-middleware=1; Path=/',
      'hello=From API',
    ]);
  });

  it('keep the handler’s cookies where routing set none, and routing’s other headers over its', () => {
    const answer = new Response('{}', {
      headers: [
        ['set-cookie', 'hello=From API'],
        ['x-said', 'handler'],
      ],
    });

    const laid = withRoutingHeaders(answer, new Headers({ 'x-said': 'routing' })).headers;

    expect(laid.getSetCookie()).toStrictEqual(['hello=From API']);
    expect(laid.get('x-said')).toBe('routing');
  });

  /**
   * A `Link` routing collected is set on the response before the page renders, and the page appends
   * its own preloads after it (`router-server.ts`, `app-page-runtime.ts`): a Proxy's alternate
   * links and the font preloads of `next/font` both go out, routing's first
   * (`proxy-link-header-cache-revalidation`).
   */
  it('put routing’s Link ahead of the handler’s preloads, not in their place', () => {
    const alternate =
      '</ru>; rel="alternate"; hreflang="ru", </>; rel="alternate"; hreflang="x-default"';
    const preload = '</_next/static/media/font.woff2>; rel=preload; as="font"; crossorigin=""';
    const answer = new Response('<html></html>', {
      headers: [
        ['link', preload],
        ['x-said', 'handler'],
      ],
    });

    const laid = withRoutingHeaders(
      answer,
      new Headers({ link: alternate, 'x-said': 'routing' }),
    ).headers;

    expect(laid.get('link')).toBe(`${alternate}, ${preload}`);
    expect(laid.get('x-said')).toBe('routing');
  });

  it('send routing’s Link alone where the handler named none', () => {
    const answer = new Response('<html></html>');
    const alternate = '</en>; rel="alternate"; hreflang="en"';

    expect(withRoutingHeaders(answer, new Headers({ link: alternate })).headers.get('link')).toBe(
      alternate,
    );
  });
});
