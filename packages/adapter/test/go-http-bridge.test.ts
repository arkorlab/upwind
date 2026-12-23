import { describe, expect, it, vi } from 'vitest';

interface Exchange {
  routeId: string;
  commit(status: number, headers: readonly (readonly [string, string])[]): void;
  read(): Promise<ReadableStreamReadResult<Uint8Array>>;
  write(chunk: Uint8Array): Promise<void>;
  onCancel(callback: () => void): void;
}

interface GoScope {
  upwindHTTP: Exchange;
  fetch: typeof fetch;
}
type Guest = (exchange: Exchange, transport: typeof fetch) => Promise<void>;
type Serve = (
  ...args: [
    runtime: new (scope: GoScope) => unknown,
    module: WebAssembly.Module,
    routeId: string,
    request: Request,
    environment?: Record<string, string>,
  ]
) => Promise<Response>;

// This is the ESM asset the adapter packages alongside the compiler's wasm_exec.js.
const bridgeUrl = new URL('../src/go-http/bridge.mjs', import.meta.url);
const { serveGoRoute } = (await import(bridgeUrl.href)) as { serveGoRoute: Serve };
const emptyModule = new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0));

function program(guest: Guest) {
  return class {
    readonly importObject = {};
    readonly run: () => Promise<void>;

    // wasm_exec.js exposes this hook to the Go runtime for syscall/js callbacks.
    readonly _makeFuncWrapper = () => String;

    constructor(scope: GoScope) {
      this.run = () => guest(scope.upwindHTTP, scope.fetch);
    }
  };
}

describe('the Go Worker HTTP exchange', () => {
  it('commits headers before the first byte, holds a full queue, and cancels only its owner', async () => {
    const blocked = Promise.withResolvers<undefined>();
    const canceled = Promise.withResolvers<undefined>();
    const drain = Promise.withResolvers<undefined>();
    const stopping = program(async (exchange) => {
      exchange.onCancel(() => {
        canceled.resolve(undefined);
      });
      exchange.commit(202, [
        ['set-cookie', 'first=1'],
        ['set-cookie', 'second=2'],
      ]);
      await exchange.write(Uint8Array.of(1));
      const writing = exchange.write(Uint8Array.of(2));
      blocked.resolve(undefined);

      await expect(writing).rejects.toThrow('reader closed');

      drain.resolve(undefined);
    });
    const req = new Request('https://example.test/');
    const first = await serveGoRoute(stopping, emptyModule, 'first', req);

    expect(first.status).toBe(202);
    expect(first.headers.getSetCookie()).toStrictEqual(['first=1', 'second=2']);

    await blocked.promise;

    const proceed = Promise.withResolvers<undefined>();
    const survivor = program(async (exchange) => {
      exchange.commit(200, []);
      await proceed.promise;
      await exchange.write(new TextEncoder().encode(exchange.routeId));
    });
    const second = await serveGoRoute(survivor, emptyModule, 'second', req);
    await first.body!.cancel(new Error('reader closed'));
    await Promise.all([canceled.promise, drain.promise]);
    proceed.resolve(undefined);

    await expect(second.text()).resolves.toBe('second');
  });

  it('propagates the request signal before a response is committed and closes an unread upload', async () => {
    const aborted = Promise.withResolvers<undefined>();
    const closed = Promise.withResolvers<undefined>();
    const controller = new AbortController();
    const req = new Request('https://example.test/', {
      method: 'POST',
      body: new ReadableStream({
        cancel: () => {
          closed.resolve(undefined);
        },
      }),
      duplex: 'half',
      signal: controller.signal,
    } as RequestInit);
    const response = serveGoRoute(
      program(async (exchange) => {
        exchange.onCancel(() => {
          aborted.resolve(undefined);
        });
        await aborted.promise;
      }),
      emptyModule,
      'post',
      req,
    );
    controller.abort(new Error('client left'));

    await expect(response).rejects.toThrow('client left');

    await Promise.all([aborted.promise, closed.promise]);
  });

  it('rejects pending and subsequent reads when a partially consumed upload is aborted', async () => {
    const ready = Promise.withResolvers<Exchange>();
    const ended = Promise.withResolvers<undefined>();
    const cancelUpload = vi.fn();
    const cancelGo = vi.fn();
    const controller = new AbortController();
    const request = new Request('https://example.test/', {
      method: 'POST',
      body: new ReadableStream({
        start(stream) {
          stream.enqueue(Uint8Array.of(1));
        },
        cancel: cancelUpload,
      }),
      duplex: 'half',
      signal: controller.signal,
    } as RequestInit);
    const response = serveGoRoute(
      program(async (exchange) => {
        exchange.onCancel(cancelGo);
        ready.resolve(exchange);
        await ended.promise;
      }),
      emptyModule,
      'upload',
      request,
    );
    const exchange = await ready.promise;
    const first = await exchange.read();

    expect(first.value).toStrictEqual(Uint8Array.of(1));

    const pending = exchange.read();
    const reason = new Error('upload disconnected');
    controller.abort(reason);

    try {
      await expect(response).rejects.toBe(reason);
      await expect(pending).rejects.toBe(reason);
      await expect(exchange.read()).rejects.toBe(reason);
      expect(cancelGo).toHaveBeenCalledExactlyOnceWith();
      expect(cancelUpload).toHaveBeenCalledExactlyOnceWith(reason);
      expect(request.body?.locked).toBe(false);
    } finally {
      ended.resolve(undefined);
    }
  });

  it('returns redirect responses to the Go client to apply its redirect and header policies', async () => {
    using transport = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: 'https://other.example.test/' },
      }),
    );
    const request = new Request('https://example.test/');
    const answer = await serveGoRoute(
      program(async (exchange, send) => {
        const response = await send('https://upstream.example.test/');
        exchange.commit(response.status, [...response.headers]);
      }),
      emptyModule,
      'redirect',
      request,
    );

    const [url, init] = transport.mock.calls[0]!;

    expect(url).toBe('https://upstream.example.test/');
    expect(init?.redirect).toBe('manual');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(answer.status).toBe(302);
    expect(answer.headers.get('location')).toBe('https://other.example.test/');
  });

  it('rejects an environment whose estimated startup layout reaches 8 KiB', async () => {
    const guest = program((exchange) => {
      exchange.commit(204, []);
      return Promise.resolve();
    });
    const request = new Request('https://example.test/');
    const accepted = await serveGoRoute(guest, emptyModule, 'id', request, {
      FOO: 'é'.repeat(4069),
    });

    expect(accepted.status).toBe(204);
    await expect(
      serveGoRoute(guest, emptyModule, 'id', request, { FOO: 'é'.repeat(4070) }),
    ).rejects.toThrow(/^Go Route Handler environment exceeds the 8 KiB js\/wasm startup limit$/u);
  });
});
