import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { runInNewContext } from 'node:vm';

import {
  isWebSocketResponseBridgeSource,
  webSocketResponseBridge,
  WEBSOCKET_RESPONSE_SYMBOL,
} from '@stayingupwind/core/next';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const nextRoot = dirname(require.resolve('next/package.json'));
const SEND_FILE = join(nextRoot, 'dist/server/send-response.js');
/** A 16.4 release beside the repository's: its serializer asks `getHeader`, 16.5's `hasHeader`. */
const RELEASES = [
  { label: 'Next', root: nextRoot },
  { label: 'Next 16.4', root: dirname(require.resolve('next-16-4-5/package.json')) },
  { label: 'the Next 16.6 canaries', root: nextRoot, reshape: asCanary },
  { label: 'the Next 16.6 canaries from 35', root: nextRoot, reshape: asCanary35 },
];

interface NodeResponse {
  readonly originalResponse: Record<string | symbol, unknown>;
  readonly getHeader: (name: string) => string | undefined;
  readonly hasHeader: (name: string) => boolean;
  readonly appendHeader: (name: string, value: string) => void;
}

type Send = (
  request: { readonly method: string },
  node: NodeResponse,
  response: Response,
) => Promise<void>;

/**
 * The installed serializer as the 16.6 canaries write it: the status text and the body each read into
 * a variable of its own, and a body there is none of answered ahead of one there is.
 */
function asCanary(source: string): string {
  const status = 'res.statusMessage = response.statusText;';
  const body = /if \(response\.body && req\.method !== 'HEAD'\) \{/u;

  expect(source).toContain(status);
  expect(source).toMatch(body);

  return source
    .replace(
      status,
      'const statusText = response.statusText;\n        res.statusMessage = statusText;',
    )
    .replace(body, "const body = response.body;\n        if (body && req.method !== 'HEAD') {");
}

/**
 * The same from canary 35: `originalResponse` is taken first, for a fast path that copies the status of
 * a response it holds without a stream, and answers it there.
 */
function asCanary35(source: string): string {
  const canary = asCanary(source);
  const status = 'res.statusCode = response.status;';
  const taken = 'const { originalResponse } = res;';

  expect(canary).toContain(status);
  expect(canary).toContain(taken);

  const fastPath = `${taken}
        const fast = response[Symbol.for('next.response.fastSend')]?.call(response);
        if (fast !== undefined) {
            res.statusCode = fast.status;
            res.statusMessage = fast.statusText;
            originalResponse.end(fast.rawBody);
            return;
        }
        `;
  return canary.replace(taken, '').replace(status, () => fastPath + status);
}

/** The headers the serializer lets repeat, and the one it leaves out, as a minifier writes them. */
const REPEATED = [
  'let s=new Set(["set-cookie","www-authenticate","proxy-authenticate","vary"]);',
  'for(let[o]of r.headers)"x-middleware-set-cookie"===o||s.has(o);',
].join('');
/** The canaries' serializer as Next.js minifies it into its server runtime. */
const MINIFIED = [
  'async function f(e,t,r,n){t.statusCode=r.status;let a=r.statusText;t.statusMessage=a;',
  REPEATED,
  'let{originalResponse:i}=t,l=r.body;if(!l||"HEAD"===e.method)return void i.end();await p(l,i,n)}',
].join('');
/** That of canary 35, up to where it has merged the headers, and from there. */
const MINIFIED_35 = {
  headers: [
    'async function f(e,t,r,n){let{originalResponse:a}=t,o=r[k]?.call(r);if(void 0!==o){',
    'if(t.statusCode=o.status,t.statusMessage=o.statusText,"HEAD"===e.method){a.end();return}',
    'return void a.end(o.rawBody)}',
    't.statusCode=r.status;let l=r.statusText;t.statusMessage=l,r.headers.forEach((r,n)=>{h(e,t,n,r)});',
    REPEATED,
  ].join(''),
  body: 'let c=r.body;if(!c||"HEAD"===e.method)return void a.end();await p(c,a,n)}',
};
/** That of canary 38, where the minifier has another name go ahead of `originalResponse`. */
const MINIFIED_38 = {
  ...MINIFIED_35,
  headers: MINIFIED_35.headers.replace(
    'let{originalResponse:a}=t,o=r[k]?.call(r);',
    'let o,{originalResponse:a}=t;try{o=r[k]?.call(r)}catch(e){throw v(t),e}',
  ),
};

function serializer(root = nextRoot, reshape = (source: string): string => source): Send {
  const file = join(root, 'dist/server/send-response.js');
  const exports: { sendResponse?: Send } = {};
  const rewritten = webSocketResponseBridge(reshape(readFileSync(file, 'utf8')));
  // eslint-disable-next-line sonarjs/code-eval -- Execute only the installed Next serializer after this package's checked build rewrite.
  runInNewContext(rewritten.contents, {
    exports,
    require: createRequire(file),
    process,
    Symbol,
    Error,
  });
  if (exports.sendResponse === undefined) throw new Error('Next exported no response serializer');
  return exports.sendResponse;
}

describe('next WebSocket response transport', () => {
  it.each([
    'server/send-response.js',
    'esm/server/send-response.js',
    'server/route-modules/app-route/module.js',
    'esm/server/route-modules/app-route/module.js',
    'compiled/next-server/server.runtime.prod.js',
    'compiled/next-server/app-route.runtime.prod.js',
  ])('covers the installed Next copy %s', (file) => {
    const source = readFileSync(join(nextRoot, 'dist', file), 'utf8');

    expect(isWebSocketResponseBridgeSource(source)).toBe(true);
    expect(webSocketResponseBridge(source).edits).toBeGreaterThan(0);
  });

  it.each(RELEASES)(
    'hands off only after $label has merged headers and cookies, without ending the socket',
    async ({ root, reshape }) => {
      const end = vi.fn();
      const accepted = vi.fn();
      const headers = new Headers({ 'x-existing': 'routing', 'set-cookie': 'first=1' });
      const node = {
        originalResponse: { end, [Symbol.for(WEBSOCKET_RESPONSE_SYMBOL)]: accepted },
        getHeader: (name: string) => headers.get(name) ?? undefined,
        hasHeader: (name: string) => headers.has(name),
        appendHeader: (name: string, value: string) => {
          headers.append(name, value);
        },
      };
      const response = new Response(null, {
        headers: { 'x-existing': 'handler', 'set-cookie': 'second=2', 'x-handler': 'yes' },
      });
      Object.defineProperties(response, { status: { value: 101 }, webSocket: { value: {} } });
      await serializer(root, reshape)({ method: 'GET' }, node, response);

      expect(accepted).toHaveBeenCalledExactlyOnceWith(response);
      expect(headers.get('x-existing')).toBe('routing');
      expect(headers.get('x-handler')).toBe('yes');
      expect(headers.getSetCookie()).toStrictEqual(['first=1', 'second=2']);
      expect(end).not.toHaveBeenCalled();
    },
  );

  it('keeps ordinary empty responses on Next’s original serializer', async () => {
    const end = vi.fn();
    const accepted = vi.fn();
    await serializer()(
      { method: 'GET' },
      {
        originalResponse: { end, [Symbol.for(WEBSOCKET_RESPONSE_SYMBOL)]: accepted },
        getHeader: vi.fn<NodeResponse['getHeader']>(),
        hasHeader: vi.fn<NodeResponse['hasHeader']>(),
        appendHeader: vi.fn<NodeResponse['appendHeader']>(),
      },
      new Response(null, { status: 204 }),
    );

    expect(end).toHaveBeenCalledExactlyOnceWith();
    expect(accepted).not.toHaveBeenCalled();
  });

  it('takes the canaries’ serializer minified, its declarations joined into one', () => {
    expect(webSocketResponseBridge(MINIFIED).edits).toBe(1);
  });

  it.each([
    { label: 'canary 35', ...MINIFIED_35 },
    { label: 'canary 38', ...MINIFIED_38 },
  ])(
    'takes the one after the fast path of $label minified, and leaves the fast path alone',
    ({ headers, body }) => {
      // The same names in the next function of the file, whose body is no answer of Next.js's.
      const next = 'function g(o){let c=o.body;return c}';

      const { contents, edits } = webSocketResponseBridge(`${headers}${body}${next}`);

      expect(edits).toBe(1);
      expect(contents.startsWith(`${headers}if(r.status===101&&r.webSocket!=null){`)).toBe(true);
      expect(contents.endsWith(`return send(r);}${body}${next}`)).toBe(true);
    },
  );

  it('refuses one it could hand off only in the middle of a declaration', () => {
    const joined = MINIFIED.replace('let{originalResponse:i}=t,', 'let o,{originalResponse:i}=t,');

    expect(joined).not.toBe(MINIFIED);
    expect(() => webSocketResponseBridge(joined)).toThrow(/serializer/u);
  });

  it.each([
    { label: 'the canaries', next: MINIFIED },
    { label: 'canary 35', next: `${MINIFIED_35.headers}${MINIFIED_35.body}` },
    { label: 'canary 38', next: `${MINIFIED_38.headers}${MINIFIED_38.body}` },
  ])('leaves a status the application copies in one chunk with $label', ({ next }) => {
    // Under the names the minifier gave Next.js's own, on either side of it.
    const proxy =
      'function h(t,r){t.statusCode=r.status,t.statusMessage=r.statusText;return t.end(r.body)}';

    const { contents, edits } = webSocketResponseBridge(`${proxy}${next}${proxy}`);

    expect(edits).toBe(1);
    expect(contents).toBe(`${proxy}${webSocketResponseBridge(next).contents}${proxy}`);
  });

  /** Handlers that answer with a `fetch`, in the chunk Turbopack makes of what every route imports. */
  const PROXIES = [
    'function b(b,a){b.statusCode=a.status,b.statusMessage=a.statusText;return b.send(a.body)}',
    'async function c(a){let b=await fetch(a),{originalResponse:d}=e;if(b.body)return d}',
  ];

  it.each([
    ['ahead of', (next: string) => [...PROXIES, next]],
    ['behind', (next: string) => [next, ...PROXIES]],
  ])('leaves an application that copies a status over itself as it is, %s Next’s', (_, chunk) => {
    const send = readFileSync(SEND_FILE, 'utf8');
    const { contents, edits } = webSocketResponseBridge(chunk(send).join('\n'));

    expect(edits).toBe(1);
    expect(contents).toBe(chunk(webSocketResponseBridge(send).contents).join('\n'));
  });

  it('does not take an application’s own proxy for Next’s serializer', () => {
    const proxy = [
      'const HOP_BY_HOP = ["connection", "proxy-authenticate", "x-middleware-set-cookie"];',
      'const originalResponse = await fetch(url);',
      ...PROXIES,
    ].join('\n');

    expect(isWebSocketResponseBridgeSource(proxy)).toBe(false);
  });

  it.each(RELEASES)(
    'refuses a changed copy of the serializer of $label beside one it knows',
    ({ root, reshape }) => {
      const send = readFileSync(join(root, 'dist/server/send-response.js'), 'utf8');
      const known = reshape?.(send) ?? send;
      const changed = known.replaceAll('response.body', 'bodyOf(response)');

      expect(webSocketResponseBridge(`${known}\n${known}`).edits).toBe(2);
      expect(() => webSocketResponseBridge(`${known}\n${changed}`)).toThrow(/serializer/u);
      expect(() => webSocketResponseBridge(`${changed}\n${known}`)).toThrow(/serializer/u);
    },
  );

  it('refuses a changed serializer or cookie merge instead of silently losing a socket', () => {
    const send = readFileSync(SEND_FILE, 'utf8');

    expect(() =>
      webSocketResponseBridge(send.replace('const { originalResponse } = res;', '')),
    ).toThrow(/serializer/u);

    const cookies = readFileSync(
      join(nextRoot, 'dist/server/route-modules/app-route/module.js'),
      'utf8',
    );

    expect(() =>
      webSocketResponseBridge(cookies.replace('new Response(res.body, {', 'Response.json({')),
    ).toThrow(/cookie response/u);
  });
});
