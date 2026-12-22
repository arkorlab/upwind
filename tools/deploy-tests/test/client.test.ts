import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiError, createClient } from '../src/client.ts';
import type { Config } from '../src/config.ts';

/** Its waits on the fake clock, which `vi.useFakeTimers` leaves this module's out of. */
vi.mock(import('node:timers/promises'), () => {
  return {
    setTimeout: (
      ms?: number,
      value?: unknown,
      { signal }: { signal?: AbortSignal | undefined } = {},
    ) => {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, ms, value);
        signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    },
  };
});

const config: Config = {
  baseUrl: 'https://api.example.test',
  projectId: 'prj_test',
  token: 'private-deploy-test-token',
  settleMs: 0,
};

function answer(body: unknown, status = 400): Response {
  return Response.json(body, { status });
}

async function refusal(request: Promise<unknown>): Promise<ApiError> {
  try {
    await request;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('the request did not return an API refusal');
}

/** `503` with what the host sends while it takes no deployment. */
function paused(retryAfter: string | undefined): Response {
  return Response.json(
    { error: { code: 'deploys_paused', message: 'the platform is being deployed' } },
    { status: 503, ...(retryAfter !== undefined && { headers: { 'retry-after': retryAfter } }) },
  );
}

/** A host that answers every call so, each with an answer of its own to read. */
function answering(times: number, retryAfter: string | undefined) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  for (let asked = 0; asked < times; asked += 1) fetch.mockResolvedValueOnce(paused(retryAfter));
  return fetch;
}

const FINALIZED = { run: { id: 'run_test' } };

describe('a host that takes no deployment for now', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('is asked again once the time it gives is over, for as long as a deploy of its own takes', async () => {
    vi.useFakeTimers();
    const fetch = answering(5, '60').mockResolvedValue(answer(FINALIZED, 200));
    vi.stubGlobal('fetch', fetch);
    let done = false;
    const finalized = (async () => {
      const answered = await createClient(config).finalize('dpl_test');
      done = true;
      return answered;
    })();

    await vi.advanceTimersByTimeAsync(59_999);

    expect(fetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(4 * 60_000);

    expect(fetch).toHaveBeenCalledTimes(5);
    expect(done).toBe(false);

    await vi.advanceTimersByTimeAsync(1);

    await expect(finalized).resolves.toBe('run_test');
    expect(fetch).toHaveBeenCalledTimes(6);
  });

  it('is asked for ten minutes, however short each wait it gives, and then given up on', async () => {
    vi.useFakeTimers();
    const fetch = answering(601, '1').mockResolvedValue(answer(FINALIZED, 200));
    vi.stubGlobal('fetch', fetch);
    const refused = refusal(createClient(config).finalize('dpl_test'));
    await vi.advanceTimersByTimeAsync(599_999);

    expect(fetch).toHaveBeenCalledTimes(600);

    await vi.advanceTimersByTimeAsync(1);

    await expect(refused).resolves.toMatchObject({ status: 503, code: 'deploys_paused' });
    expect(fetch).toHaveBeenCalledTimes(601);
  });

  it('is given up on at the end of the suite’s hook, saying what it was waiting for', async () => {
    vi.useFakeTimers();
    const fetch = answering(3, '60');
    vi.stubGlobal('fetch', fetch);
    const hook = new AbortController();
    const refused = refusal(createClient(config, hook.signal).finalize('dpl_test'));
    setTimeout(() => {
      hook.abort();
    }, 90_000);
    await vi.advanceTimersByTimeAsync(90_000);

    await expect(refused).resolves.toMatchObject({ status: 503, code: 'deploys_paused' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    { said: 'nothing', header: undefined, calls: 4 },
    { said: 'nonsense', header: 'soon', calls: 4 },
  ])('is a failure like any other where it says $said of when', async ({ header, calls }) => {
    vi.useFakeTimers();
    const fetch = answering(calls + 1, header);
    vi.stubGlobal('fetch', fetch);
    const refused = refusal(createClient(config).finalize('dpl_test'));
    await vi.advanceTimersByTimeAsync(60_000);

    await expect(refused).resolves.toMatchObject({ status: 503, code: 'deploys_paused' });
    expect(fetch).toHaveBeenCalledTimes(calls);
  });

  it('is asked again after a second at least, and a minute at most, whatever it says', async () => {
    vi.useFakeTimers();
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(paused('0'))
      .mockResolvedValueOnce(paused('3600'))
      .mockResolvedValue(answer(FINALIZED, 200));
    vi.stubGlobal('fetch', fetch);
    const finalized = createClient(config).finalize('dpl_test');
    await vi.advanceTimersByTimeAsync(999);

    expect(fetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);

    expect(fetch).toHaveBeenCalledTimes(2);

    // The hour it says next, held to a minute.
    await vi.advanceTimersByTimeAsync(59_999);

    expect(fetch).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(1);

    await expect(finalized).resolves.toBe('run_test');
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});

describe('api refusal diagnostics', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the host reason beside the status and code without retrying a refusal', async () => {
    const reason = 'Native Function Containers currently require hosted Git builds only';
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(answer({ error: { code: 'invalid_request', message: reason } }));
    vi.stubGlobal('fetch', fetch);

    const error = await refusal(createClient(config).getProject());

    expect(error).toMatchObject({
      name: 'ApiError',
      status: 400,
      code: 'invalid_request',
      message: `HTTP 400 (invalid_request): ${reason}`,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    { body: 'not JSON', code: 'unknown' },
    { body: JSON.stringify(null), code: 'unknown' },
    { body: JSON.stringify([]), code: 'unknown' },
    { body: JSON.stringify({ error: [] }), code: 'unknown' },
    { body: JSON.stringify({ error: { code: 'invalid_request' } }), code: 'invalid_request' },
    {
      body: JSON.stringify({ error: { code: 'invalid_request', message: null } }),
      code: 'invalid_request',
    },
    {
      body: JSON.stringify({ error: { code: 'invalid_request', message: 42 } }),
      code: 'invalid_request',
    },
    {
      body: JSON.stringify({ error: { code: 'invalid_request', message: ' \n\0 ' } }),
      code: 'invalid_request',
    },
  ])('keeps the status/code fallback for $body', async ({ body, code }) => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status: 400 })),
    );

    const error = await refusal(createClient(config).getProject());

    expect(error).toMatchObject({ status: 400, code, message: `HTTP 400 (${code})` });
  });

  it('keeps a useful message when the host omitted a valid code', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(answer({ error: { code: 42, message: 'The artifact is invalid' } })),
    );

    const error = await refusal(createClient(config).getProject());

    expect(error).toMatchObject({
      status: 400,
      code: 'unknown',
      message: 'HTTP 400 (unknown): The artifact is invalid',
    });
  });

  it('redacts credentials in both the displayed code and reason', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          answer({ error: { code: config.token, message: `Do not display ${config.token}` } }),
        ),
    );

    const error = await refusal(createClient(config).getProject());

    expect(error.code).toBe(config.token);
    expect(error.message).toBe('HTTP 400 ([redacted]): Do not display [redacted]');
  });

  it('remembers sent secret environment values for later refusals and removes longer values first', async () => {
    const secret = 'private-environment-value';
    const longer = `${secret}-longer`;
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(answer({}, 200))
      .mockResolvedValueOnce(
        answer({
          error: {
            code: 'invalid_request',
            message: `${longer} ${secret} ${config.token}`,
          },
        }),
      );
    vi.stubGlobal('fetch', fetch);
    const client = createClient(config);
    await client.putEnv([
      { name: 'FIRST', value: secret, secret: true },
      { name: 'SECOND', value: longer, secret: true },
      { name: 'KEPT', value: null, secret: true },
    ]);

    const error = await refusal(client.finalize('dpl_test'));

    expect(error.message).toBe('HTTP 400 (invalid_request): [redacted] [redacted] [redacted]');
  });

  it('redacts secret environment values when the PUT itself fails', async () => {
    const secret = 'private-environment-value';
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          answer({ error: { code: 'invalid_request', message: `Cannot accept ${secret}` } }),
        ),
    );

    const error = await refusal(
      createClient(config).putEnv([{ name: 'SECRET', value: secret, secret: true }]),
    );

    expect(error.message).toBe('HTTP 400 (invalid_request): Cannot accept [redacted]');
  });

  it('remembers a secret value returned by the host without hiding plain environment values', async () => {
    const secret = 'private-returned-value';
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        answer(
          {
            env: [
              { name: 'SECRET', value: secret, secret: true },
              { name: 'PLAIN', value: 'plain-value', secret: false },
            ],
          },
          200,
        ),
      )
      .mockResolvedValueOnce(
        answer({
          error: {
            code: 'invalid_request',
            message: `${secret} plain-value`,
          },
        }),
      );
    vi.stubGlobal('fetch', fetch);
    const client = createClient(config);
    await client.getEnv();

    const error = await refusal(client.getProject());

    expect(error.message).toBe('HTTP 400 (invalid_request): [redacted] plain-value');
  });

  it('normalizes control characters and line breaks without changing the structured code', async () => {
    const code = 'invalid_request\n::warning::';
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(
        answer({
          error: { code, message: '  rejected\r\n\t::error::\0 details\u{2028} here  ' },
        }),
      ),
    );

    const error = await refusal(createClient(config).getProject());

    expect(error.code).toBe(code);
    expect(error.message).toBe(
      'HTTP 400 (invalid_request ::warning::): rejected ::error:: details here',
    );
  });

  it('redacts before truncating a long reason to one bounded log line', async () => {
    const padding = 'x'.repeat(2000);
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(
        answer({
          error: {
            code: 'invalid_request',
            message: `${padding} ${config.token} ${padding}`,
          },
        }),
      ),
    );

    const error = await refusal(createClient(config).getProject());

    expect(error.message).toHaveLength(2048);
    expect(error.message).toMatch(/^HTTP 400 \(invalid_request\): /u);
    expect(error.message).toContain('[redacted]');
    expect(error.message).not.toContain(config.token);
    expect(error.message).toMatch(/…$/u);
  });
});
