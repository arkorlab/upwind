import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CloudflareApiError,
  createCloudflareClient,
  listPages,
  READ_TIMEOUT_MS,
  unlessMissing,
  WRITE_TIMEOUT_MS,
} from '../../src/deploy/cloudflare/client.ts';
import { AGAIN_MS, GONE_MS, UndeliveredError } from '../../src/deploy/deploy-fetch.ts';
import { fakeCloudflare } from './fake-cloudflare.ts';

const GONE = 'api.cloudflare.com could not be reached: getaddrinfo ENOTFOUND api.cloudflare.com';

/** The fake account's API behind a connection that ends its first requests with these. */
function behind(fake: ReturnType<typeof fakeCloudflare>, failures: readonly Error[]) {
  const left = [...failures];
  const waits: number[] = [];
  let ms = 0;
  const client = createCloudflareClient({
    apiToken: 'token',
    fetch: (input, init) => {
      const failure = left.shift();
      return failure === undefined ? fake.fetch(input, init) : Promise.reject(failure);
    },
    sleep: (waited) => {
      waits.push(waited);
      ms += waited;
      return Promise.resolve();
    },
    now: () => ms,
    random: () => 0.5,
  });
  return { client, waits };
}

const EXPIRED = new Error('the cf login has expired');

/** The same behind a login that gives each of these in turn, then the last for good, and what was sent. */
function loggedIn(
  fake: ReturnType<typeof fakeCloudflare>,
  tokens: readonly (string | Error)[],
  failures: readonly Error[] = [],
) {
  const left = [...failures];
  const sent: (string | null)[] = [];
  let asked = 0;
  let ms = 0;
  const client = createCloudflareClient({
    apiToken: () => {
      const token = tokens[Math.min(asked, tokens.length - 1)];
      asked += 1;
      return typeof token === 'string' ? Promise.resolve(token) : Promise.reject(token ?? EXPIRED);
    },
    fetch: (input, init) => {
      sent.push(new Request(input, init).headers.get('authorization'));
      const failure = left.shift();
      return failure === undefined ? fake.fetch(input, init) : Promise.reject(failure);
    },
    sleep: (waited) => {
      ms += waited;
      return Promise.resolve();
    },
    now: () => ms,
  });
  return { client, sent };
}

function clientOf(
  fake: ReturnType<typeof fakeCloudflare>,
  waits: number[] = [],
  random: () => number = () => 0.5,
) {
  return createCloudflareClient({
    apiToken: 'token',
    fetch: fake.fetch,
    sleep: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
    random,
  });
}

describe('the Cloudflare client', () => {
  it('reads the result out of the envelope', async () => {
    const fake = fakeCloudflare();
    const answer = await clientOf(fake).request<{ subdomain: string }>(
      'GET',
      '/accounts/account-1/workers/subdomain',
    );

    expect(answer.result).toStrictEqual({ subdomain: 'example' });
  });

  it('keeps what Cloudflare said when it refuses', async () => {
    const fake = fakeCloudflare();
    const refused = clientOf(fake).request('GET', '/accounts/account-1/r2/buckets/missing');

    await expect(refused).rejects.toBeInstanceOf(CloudflareApiError);
    await expect(refused).rejects.toMatchObject({ status: 404, codes: [10_007], notFound: true });
    await expect(refused).rejects.toThrow(/bucket not found \(10007\)/u);
  });

  it('asks again after the wait a 429 names, and never sooner', async () => {
    const fake = fakeCloudflare();
    fake.fail({ path: /\/workers\/subdomain$/u }, 429, { headers: { 'retry-after': '3' } });
    const waits: number[] = [];
    const answer = await clientOf(fake, waits, () => 0).request(
      'GET',
      '/accounts/account-1/workers/subdomain',
    );

    expect(answer.result).toStrictEqual({ subdomain: 'example' });
    expect(waits).toStrictEqual([3000]);
    expect(fake.requests.filter((request) => request.path.endsWith('/subdomain'))).toHaveLength(2);

    fake.fail({ path: /\/workers\/subdomain$/u }, 429, { headers: { 'retry-after': '3' } });
    const later: number[] = [];
    await clientOf(fake, later, () => 0.999).request(
      'GET',
      '/accounts/account-1/workers/subdomain',
    );

    expect(later).toStrictEqual([3599]);
  });

  it('asks again after a 5xx, waiting longer each time, and gives up after five', async () => {
    const fake = fakeCloudflare();
    fake.fail({ path: /\/workers\/subdomain$/u }, 503, { times: 10 });
    const waits: number[] = [];

    await expect(
      clientOf(fake, waits).request('GET', '/accounts/account-1/workers/subdomain'),
    ).rejects.toMatchObject({ status: 503 });
    expect(waits).toStrictEqual([1000, 2000, 4000, 8000]);
  });

  it('never makes a request that creates twice, unless told it may', async () => {
    const fake = fakeCloudflare();
    fake.fail({ method: 'POST', path: /\/r2\/buckets$/u }, 503);

    await expect(
      clientOf(fake).request('POST', '/accounts/account-1/r2/buckets', { body: { name: 'b' } }),
    ).rejects.toMatchObject({ status: 503 });
    expect(fake.buckets.has('b')).toBe(false);

    fake.fail({ method: 'POST', path: /\/r2\/buckets$/u }, 503);
    await clientOf(fake).request('POST', '/accounts/account-1/r2/buckets', {
      body: { name: 'b' },
      repeatable: true,
    });

    expect(fake.buckets.has('b')).toBe(true);
  });

  it('lists every page', async () => {
    const fake = fakeCloudflare();
    for (let index = 0; index < 5; index += 1) {
      fake.kv.set(`kv-${index}`, { id: `kv-${index}`, title: `t${index}` });
    }
    const listed = await listPages(clientOf(fake), '/accounts/account-1/storage/kv/namespaces', {
      perPage: 2,
    });

    expect(listed).toHaveLength(5);
  });

  it('reads on where a page holds fewer than it was asked for, and not where it is the last', async () => {
    const all = ['a', 'b', 'c', 'd'];
    let pages = 0;
    const listing = (says: Record<string, number>): Promise<string[]> => {
      pages = 0;
      const client = createCloudflareClient({
        apiToken: 'token',
        fetch: (input) => {
          pages += 1;
          const page = Number(new URL(new Request(input).url).searchParams.get('page'));
          const result = all.slice((page - 1) * 2, page * 2);
          return Promise.resolve(Response.json({ success: true, result, result_info: says }));
        },
      });
      return listPages<string>(client, '/things', { perPage: 100 });
    };

    // Two to a page, whatever was asked for: the third, of none, is where the list ends.
    await expect(listing({ per_page: 2 })).resolves.toStrictEqual(all);
    expect(pages).toBe(3);

    await expect(listing({ per_page: 2, total_pages: 2 })).resolves.toStrictEqual(all);
    expect(pages).toBe(2);
  });

  it('gives up on a list that never ends', async () => {
    const client = createCloudflareClient({
      apiToken: 'token',
      fetch: () => Promise.resolve(Response.json({ success: true, result: ['a', 'b'] })),
    });

    await expect(listPages(client, '/things', { perPage: 2 })).rejects.toThrow(
      "Cloudflare's list of /things did not end within 200 pages",
    );
  });

  it('reads a missing thing as nothing, and anything else as the failure it is', async () => {
    const fake = fakeCloudflare();
    const client = clientOf(fake);

    await expect(
      unlessMissing(client.request('GET', '/accounts/account-1/r2/buckets/missing')),
    ).resolves.toBeUndefined();
    await expect(
      unlessMissing(client.request('GET', '/accounts/another/r2/buckets/missing')),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('answers a missing object as nothing, and a write with nowhere to go as a failure', async () => {
    const fake = fakeCloudflare();
    fake.buckets.set(
      'b',
      new Map([['a/b.txt', { bytes: new TextEncoder().encode('hi'), contentType: 'text/plain' }]]),
    );
    const client = clientOf(fake);

    await expect(
      client.raw('GET', '/accounts/account-1/r2/buckets/b/objects/missing'),
    ).resolves.toBeUndefined();

    const found = await client.raw('GET', '/accounts/account-1/r2/buckets/b/objects/a/b.txt');

    await expect(found?.text()).resolves.toBe('hi');
    await expect(
      client.raw('PUT', '/accounts/account-1/r2/buckets/gone/objects/a', { body: 'hi' }),
    ).rejects.toMatchObject({ status: 404, notFound: true });
  });

  it('asks a login for its token before each attempt, and sends the one it gives', async () => {
    const fake = fakeCloudflare();
    fake.fail({ path: /\/workers\/subdomain$/u }, 503);
    const { client, sent } = loggedIn(fake, ['token-1', 'token-2']);

    await expect(
      client.request('GET', '/accounts/account-1/workers/subdomain'),
    ).resolves.toMatchObject({ result: { subdomain: 'example' } });
    expect(sent).toStrictEqual(['Bearer token-1', 'Bearer token-2']);
  });
});

describe('a request to Cloudflare that got no answer', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // What is said on the way; read where a test is of it.
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is made again whatever it does, where Cloudflare cannot have had all of it', async () => {
    const fake = fakeCloudflare();
    const gone = new UndeliveredError(GONE);
    const { client, waits } = behind(fake, [gone, gone]);

    await client.request('POST', '/accounts/account-1/r2/buckets', { body: { name: 'b' } });

    expect(fake.buckets.has('b')).toBe(true);
    expect(waits).toStrictEqual([AGAIN_MS, AGAIN_MS]);
    expect(vi.mocked(console.warn).mock.calls).toStrictEqual([[`upwind: ${GONE}; trying again`]]);
  });

  it('was not made, and says so, where the network stays gone', async () => {
    const fake = fakeCloudflare();
    const { client, waits } = behind(
      fake,
      Array.from({ length: GONE_MS / AGAIN_MS + 1 }, () => new UndeliveredError(GONE)),
    );
    const failed = client.request('GET', '/accounts/account-1/workers/subdomain');

    await expect(failed).rejects.toBeInstanceOf(UndeliveredError);
    await expect(failed).rejects.toThrow(
      `GET /accounts/account-1/workers/subdomain failed: ${GONE}`,
    );
    expect(waits).toHaveLength(GONE_MS / AGAIN_MS);
    expect(fake.requests).toStrictEqual([]);
  });

  it('may have been made where an attempt before the network went may have been', async () => {
    const { client } = behind(fakeCloudflare(), [
      new Error('there was no answer for 150 s'),
      ...Array.from({ length: GONE_MS / AGAIN_MS + 1 }, () => new UndeliveredError(GONE)),
    ]);

    await expect(
      client.request('PUT', '/accounts/account-1/r2/buckets/b/objects/a', {
        body: 'hi',
        repeatable: true,
      }),
    ).rejects.toMatchObject({ name: 'CloudflareApiError', status: 0 });
  });

  it('is made again where it was lost only where it may be, and is said to be', async () => {
    const fake = fakeCloudflare();
    const lost = new Error('there was no answer for 150 s');
    const read = behind(fake, [lost]);

    await read.client.request('GET', '/accounts/account-1/workers/subdomain');

    expect(read.waits).toStrictEqual([1000]);
    expect(vi.mocked(console.warn).mock.calls).toStrictEqual([
      [
        'upwind: GET /accounts/account-1/workers/subdomain failed: there was no answer for 150 s; trying again',
      ],
    ]);

    await expect(
      behind(fake, [lost]).client.request('POST', '/accounts/account-1/r2/buckets', {
        body: { name: 'b' },
      }),
    ).rejects.toMatchObject({ name: 'CloudflareApiError', status: 0 });
    expect(fake.buckets.has('b')).toBe(false);
  });

  it('is sent with the token the login gives by then, once it gives one', async () => {
    const fake = fakeCloudflare();
    const { client, sent } = loggedIn(
      fake,
      ['token-1', EXPIRED, 'token-2'],
      [new UndeliveredError(GONE)],
    );

    await client.request('POST', '/accounts/account-1/r2/buckets', { body: { name: 'b' } });

    expect(fake.buckets.has('b')).toBe(true);
    expect(sent).toStrictEqual(['Bearer token-1', 'Bearer token-2']);
  });

  it('was not made, and says so, where the login gives no token for it', async () => {
    const { client, sent } = loggedIn(fakeCloudflare(), [EXPIRED]);
    const failed = client.request('PUT', '/accounts/account-1/r2/buckets/b/objects/a', {
      body: 'hi',
    });

    await expect(failed).rejects.toBeInstanceOf(UndeliveredError);
    await expect(failed).rejects.toThrow(
      'PUT /accounts/account-1/r2/buckets/b/objects/a failed: the cf login has expired',
    );
    expect(sent).toStrictEqual([]);
  });

  it('was not made with a token no header can carry, and does not say it', async () => {
    const { client, sent } = loggedIn(fakeCloudflare(), ['secret-token\nsecond-line']);
    const failed = client.request('GET', '/accounts/account-1/workers/subdomain');

    await expect(failed).rejects.toBeInstanceOf(UndeliveredError);
    await expect(failed).rejects.toThrow(
      /^GET \/accounts\/account-1\/workers\/subdomain failed: the token holds a character no header can carry$/u,
    );
    expect(sent).toStrictEqual([]);
  });

  it('may have been made where an attempt before the login gave no token may have been', async () => {
    const { client, sent } = loggedIn(
      fakeCloudflare(),
      ['token-1', EXPIRED],
      [new Error('there was no answer for 150 s')],
    );

    await expect(
      client.request('PUT', '/accounts/account-1/r2/buckets/b/objects/a', {
        body: 'hi',
        repeatable: true,
      }),
    ).rejects.toMatchObject({ name: 'CloudflareApiError', status: 0 });
    expect(sent).toStrictEqual(['Bearer token-1']);
  });

  it.each([
    ['GET', READ_TIMEOUT_MS],
    ['PUT', WRITE_TIMEOUT_MS],
  ])('is waited for as long as a %s may take: %i ms', async (method, waited) => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const fake = fakeCloudflare();
    const path = '/accounts/account-1/workers/scripts/shop/schedules';

    await expect(
      clientOf(fake).request(method, path, { body: method === 'PUT' ? [] : undefined }),
    ).rejects.toMatchObject({ status: 404 });
    expect(timeout.mock.calls).toStrictEqual([[waited]]);
  });
});
