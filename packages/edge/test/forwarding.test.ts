import type { ForwardingContext } from '@stayingupwind/core/request';
import { describe, expect, it } from 'vitest';

import { buildPassthroughRequest, buildResumeRequest } from '../src/forwarding.ts';
import { forwardedResponse } from '../src/handlers/responses.ts';

const CONTEXT: ForwardingContext = {
  previewDomain: 'example.test',
  previewHost: 'customer.example.test',
  clientIp: undefined,
};
const CREDENTIALS = { cookies: ['host-session'], headers: ['host-key'] };

/** The `x-prerender-` headers a request handed on carries. */
function prerenderHeadersOf(request: Request): string[] {
  return [...request.headers.keys()].filter((name) => name.startsWith('x-prerender-'));
}

describe('forwarded native transport', () => {
  it('preserves a canonical WebSocket upgrade and application metadata while dropping host credentials', () => {
    const client = new Request('http://client.example:3000/a%2Fb?value=%2F%3F&space=one+two', {
      headers: {
        upgrade: 'WebSocket',
        connection: 'upgrade',
        'sec-websocket-protocol': 'echo',
        origin: 'https://application.example',
        cookie: 'host-session=private; application=public',
        'host-key': 'private',
      },
    });
    const forwarded = buildPassthroughRequest(client, CONTEXT, CREDENTIALS);

    expect({
      url: forwarded.url,
      upgrade: forwarded.headers.get('upgrade'),
      connection: forwarded.headers.get('connection'),
      protocol: forwarded.headers.get('sec-websocket-protocol'),
      origin: forwarded.headers.get('origin'),
      cookie: forwarded.headers.get('cookie'),
      hostKey: forwarded.headers.get('host-key'),
    }).toStrictEqual({
      url: 'https://customer.example.test/a%2Fb?value=%2F%3F&space=one+two',
      upgrade: 'websocket',
      connection: null,
      protocol: 'echo',
      origin: 'https://application.example',
      cookie: 'application=public',
      hostKey: null,
    });

    const resumed = buildResumeRequest(
      { clientRequest: client, ctx: CONTEXT, signal: client.signal },
      CREDENTIALS,
    );

    expect(resumed.url).toBe(forwarded.url);
    expect(resumed.headers.get('upgrade')).toBeNull();
  });

  it('leaves unsupported upgrades and host-owned headers out of forwarding', () => {
    const forwarded = buildPassthroughRequest(
      new Request('https://client.example/', { headers: { upgrade: 'h2c' } }),
      CONTEXT,
      CREDENTIALS,
    );

    expect(forwarded.headers.get('upgrade')).toBeNull();

    const owned = buildPassthroughRequest(
      new Request('https://client.example/', { headers: { upgrade: 'websocket' } }),
      CONTEXT,
      { headers: ['Upgrade'], cookies: [] },
    );

    expect(owned.headers.get('upgrade')).toBeNull();
  });

  /**
   * Next.js forwards a Server Action to the Function that holds it through the public origin, so
   * the forwarded request reaches the edge as a client's would, marked `x-action-forwarded`.
   */
  it('hands a forwarded Server Action on with its mark, and without internal headers', () => {
    const forwarded = buildPassthroughRequest(
      new Request('https://customer.example.test/delayed-action/edge', {
        method: 'POST',
        headers: {
          'next-action': '7f00',
          'x-action-forwarded': '1',
          'x-matched-path': '/forged',
          'x-invocation-id': 'forged',
          'x-next-revalidate-tag-token': 'forged',
        },
        body: '[]',
      }),
      CONTEXT,
      CREDENTIALS,
    );

    expect({
      action: forwarded.headers.get('next-action'),
      forwarded: forwarded.headers.get('x-action-forwarded'),
      matched: forwarded.headers.get('x-matched-path'),
      invocation: forwarded.headers.get('x-invocation-id'),
      token: forwarded.headers.get('x-next-revalidate-tag-token'),
    }).toStrictEqual({
      action: '7f00',
      forwarded: '1',
      matched: null,
      invocation: null,
      token: null,
    });
  });

  it('hands on an application x-prerender- header, and neither of Next.js’s own', () => {
    const client = new Request('https://customer.example.test/partial', {
      headers: {
        'x-prerender-methods-value': 'read',
        'x-prerender-revalidate': 'forged',
        'x-prerender-revalidate-if-generated': '1',
      },
    });

    expect(prerenderHeadersOf(buildPassthroughRequest(client, CONTEXT, CREDENTIALS))).toStrictEqual(
      ['x-prerender-methods-value'],
    );
    expect(
      prerenderHeadersOf(
        buildResumeRequest(
          { clientRequest: client, ctx: CONTEXT, signal: client.signal },
          CREDENTIALS,
        ),
      ),
    ).toStrictEqual(['x-prerender-methods-value']);
  });

  it('filters an immutable response copy without changing the source or buffering its stream', async () => {
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(opened) {
        controller = opened;
        opened.enqueue(new TextEncoder().encode('first'));
      },
    });
    const upstream = new Response(stream, {
      status: 202,
      statusText: 'Still streaming',
      headers: { 'x-arkor-private': 'hidden', 'cdn-cache-control': 'max-age=600', allowed: 'kept' },
    });
    upstream.headers.append('set-cookie', 'one=1; Domain=.example.test; Path=/');
    upstream.headers.append('set-cookie', 'two=2; Path=/other');
    const answer = forwardedResponse(upstream, CONTEXT, 'GET');

    expect({
      status: answer.status,
      statusText: answer.statusText,
      internal: answer.headers.get('x-arkor-private'),
      cdnControl: answer.headers.get('cdn-cache-control'),
      allowed: answer.headers.get('allowed'),
      cookies: answer.headers.getSetCookie(),
    }).toStrictEqual({
      status: 202,
      statusText: 'Still streaming',
      internal: null,
      cdnControl: null,
      allowed: 'kept',
      cookies: ['one=1; Path=/', 'two=2; Path=/other'],
    });
    expect({
      internal: upstream.headers.get('x-arkor-private'),
      cookie: upstream.headers.getSetCookie()[0],
    }).toStrictEqual({ internal: 'hidden', cookie: 'one=1; Domain=.example.test; Path=/' });

    const reader = answer.body!.pipeThrough(new TextDecoderStream()).getReader();

    expect((await reader.read()).value).toBe('first');

    controller!.enqueue(new TextEncoder().encode('last'));
    controller!.close();

    expect((await reader.read()).value).toBe('last');
    expect((await reader.read()).done).toBe(true);
  });

  /**
   * A WebSocket's handshake is copied with its socket, the one the client is handed: a copy of the
   * answer that lost it would have no handshake to give (cubic, upwind#179).
   */
  it('keeps the socket of a WebSocket handshake it copies', () => {
    const socket = new WebSocketPair()[0];
    const upstream = new Response(null, {
      // eslint-disable-next-line unicorn/no-invalid-response-options -- a Worker answers a handshake 101, with the socket
      status: 101,
      webSocket: socket,
      headers: { 'sec-websocket-protocol': 'echo', 'x-arkor-private': 'hidden' },
    });
    const answer = forwardedResponse(upstream, CONTEXT, 'GET');

    expect({
      status: answer.status,
      kept: answer.webSocket === socket,
      protocol: answer.headers.get('sec-websocket-protocol'),
      internal: answer.headers.get('x-arkor-private'),
    }).toStrictEqual({ status: 101, kept: true, protocol: 'echo', internal: null });
  });

  /**
   * A header the answer's `Connection` names was the one hop's, as `Connection` was, and goes with
   * it (RFC 9110 §7.6.1): named in any case, among options that name no header, which throw nothing
   * (Codex, upwind#179).
   */
  it('drops the headers its Connection names with it', () => {
    const upstream = new Response('answer', {
      headers: {
        connection: 'X-Internal, , not a name, close',
        'x-internal': 'service-hop metadata',
        allowed: 'kept',
      },
    });
    upstream.headers.append('connection', 'x-also');
    upstream.headers.set('x-also', 'more of it');
    const answer = forwardedResponse(upstream, CONTEXT, 'GET');

    expect({
      internal: answer.headers.get('x-internal'),
      also: answer.headers.get('x-also'),
      connection: answer.headers.get('connection'),
      allowed: answer.headers.get('allowed'),
    }).toStrictEqual({ internal: null, also: null, connection: null, allowed: 'kept' });
  });

  it("drops the copy of a middleware's cookies a router reads, and keeps the rest of its protocol", () => {
    const upstream = new Response('answer', {
      headers: {
        'x-middleware-set-cookie': 'session=secret; HttpOnly',
        'x-middleware-rewrite': '/elsewhere',
      },
    });
    upstream.headers.append('set-cookie', 'session=secret; Path=/; HttpOnly');
    const answer = forwardedResponse(upstream, CONTEXT, 'GET');

    expect({
      copy: answer.headers.get('x-middleware-set-cookie'),
      rewrite: answer.headers.get('x-middleware-rewrite'),
      cookies: answer.headers.getSetCookie(),
    }).toStrictEqual({
      copy: null,
      rewrite: '/elsewhere',
      cookies: ['session=secret; Path=/; HttpOnly'],
    });
  });

  /**
   * An answer to `HEAD` keeps its `Content-Length`, the length of what a `GET` is answered with: it
   * has no body to stream on, which is what the length is taken off for — an answer to `GET` loses
   * it, for the runtime to frame its body by what it streams (Codex, upwind#179).
   */
  it('keeps the length of an answer to HEAD, and takes it off a body it streams on', async () => {
    const sized = { 'content-length': '12', 'content-type': 'text/plain' };
    const head = forwardedResponse(new Response(null, { headers: sized }), CONTEXT, 'HEAD');
    const get = forwardedResponse(new Response('twelve bytes', { headers: sized }), CONTEXT, 'GET');

    expect({
      head: head.headers.get('content-length'),
      get: get.headers.get('content-length'),
    }).toStrictEqual({ head: '12', get: null });
    await expect(get.text()).resolves.toBe('twelve bytes');
  });

  /**
   * Where its status lets it say a length at all (RFC 9110 §8.6): a 204 says none, and a 205 says
   * only that it is empty (§15.3.6). A 304 says the length of what a `GET` would get, as any other
   * answer to `HEAD` does (cubic, upwind#179).
   */
  it.each([
    [204, '12', null],
    [205, '12', null],
    [205, '0', '0'],
    [304, '12', '12'],
    [404, '12', '12'],
  ])(
    'keeps the length of an answer to HEAD under %i where it may say one',
    (status, length, kept) => {
      const upstream = new Response(null, { status, headers: { 'content-length': length } });
      const head = forwardedResponse(upstream, CONTEXT, 'HEAD');

      expect([head.status, head.headers.get('content-length')]).toStrictEqual([status, kept]);
    },
  );

  /** Nor does a 1xx say one, whatever the method (RFC 9110 §8.6). */
  it('keeps no length of a WebSocket handshake answered to HEAD', () => {
    const upstream = new Response(null, {
      // eslint-disable-next-line unicorn/no-invalid-response-options -- a Worker answers a handshake 101, with the socket
      status: 101,
      webSocket: new WebSocketPair()[0],
      headers: { 'content-length': '12' },
    });

    expect(forwardedResponse(upstream, CONTEXT, 'HEAD').headers.get('content-length')).toBeNull();
  });
});
