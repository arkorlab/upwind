import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { agentClient, FAILED_WAIT_MS, KEY_POLL_MS } from '../../src/deploy/agent-client.ts';
import { createCloudflareClient } from '../../src/deploy/cloudflare/client.ts';
import { putSecret } from '../../src/deploy/cloudflare/workers.ts';
import { UndeliveredError } from '../../src/deploy/deploy-fetch.ts';
import { projectNames } from '../../src/deploy/names.ts';
import {
  projectLockBucket,
  ProjectWriteUncertainError,
  withProjectLock,
} from '../../src/deploy/project-lock.ts';
import { AGENT_HEADER, AGENT_PATHS } from '../../src/deploy/workers/protocol.ts';
import { fakeCloudflare } from './fake-cloudflare.ts';

const NAMES = projectNames('shop');
const BUCKET = projectLockBucket(NAMES);
const WRITE = '/accounts/account-1/workers/scripts/shop-agent/secrets';
const AGENT_URL = new URL('https://shop-agent.example.workers.dev/');

function scope(send: typeof fetch, sleep = vi.fn(() => Promise.resolve())) {
  return {
    client: createCloudflareClient({ apiToken: 'token', fetch: send, sleep }),
    accountId: 'account-1',
  };
}

function envelope(status: number): Response {
  return Response.json(
    { success: false, errors: [{ code: status, message: `refused with ${status}` }] },
    { status },
  );
}

function deletes(fake: ReturnType<typeof fakeCloudflare>) {
  return fake.requests.filter((request) => request.method === 'DELETE');
}

/** The account, and an agent that answers each of its requests with the next of `answers`. */
function answered(answers: readonly (() => Response)[]) {
  const fake = fakeCloudflare();
  let attempts = 0;
  const send: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).host !== AGENT_URL.host) {
      return fake.fetch(request);
    }
    const answer = answers[Math.min(attempts, answers.length - 1)];
    attempts += 1;
    return answer?.() ?? new Response(null, { status: 204 });
  };
  return { fake, send, attempts: () => attempts };
}

const absent = () => new Response('no such Worker here', { status: 500 });
const failed = () => {
  return new Response('the bucket is not there', {
    status: 500,
    headers: { [AGENT_HEADER]: '1' },
  });
};
const unavailable = () => new Response('the provider could not finish', { status: 503 });
const lost = () => {
  throw new Error('read ECONNRESET');
};
const cut = () => {
  throw new UndeliveredError('the connection broke off after 1.2 of 3.4 MB');
};
const taken = () => new Response(null, { status: 204 });
const refused = () => envelope(429);

/** The account, where requests to a path fail with each of `failures` in turn, then are answered. */
function failing(path: string, failures: readonly (() => Response)[]) {
  const fake = fakeCloudflare();
  const left = [...failures];
  let ms = 0;
  const client = createCloudflareClient({
    apiToken: 'token',
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const failure = new URL(request.url).pathname.endsWith(path) ? left.shift() : undefined;
      return failure?.() ?? fake.fetch(request);
    },
    sleep: (waited) => {
      ms += waited;
      return Promise.resolve();
    },
    now: () => ms,
  });
  return { fake, account: { client, accountId: 'account-1' } };
}

function underLock(
  send: typeof fetch,
  run: (agent: ReturnType<typeof agentClient>) => Promise<unknown>,
): Promise<unknown> {
  let ms = 0;
  const sleep = (waited: number): Promise<void> => {
    ms += waited;
    return Promise.resolve();
  };
  return withProjectLock(
    scope(send),
    NAMES,
    ({ fetch: lockedFetch }) => {
      return run(
        agentClient({ url: AGENT_URL, key: 'key', fetch: lockedFetch, sleep, now: () => ms }),
      );
    },
    { fetch: send },
  );
}

const put = (agent: ReturnType<typeof agentClient>) =>
  agent.call('PUT', `${AGENT_PATHS.blob}blobs/example`, { body: 'bytes' });

describe('uncertain writes keep project exclusion', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['network', 'server', 'malformed'] as const)(
    'does not retry a REST write with a %s outcome, or release its lock',
    async (outcome) => {
      const fake = fakeCloudflare();
      const sleep = vi.fn(() => Promise.resolve());
      let attempts = 0;
      const send: typeof fetch = async (input, init) => {
        const request = new Request(input, init);
        if (new URL(request.url).pathname.endsWith(WRITE)) {
          attempts += 1;
          if (outcome === 'network') {
            throw new TypeError('the write answer was lost');
          }
          return outcome === 'server' ? envelope(503) : new Response('not JSON');
        }
        return fake.fetch(request);
      };
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => {
        // Keep the expected warning out of the test output.
      });

      const status = outcome === 'server' ? 503 : 200;

      await expect(
        withProjectLock(scope(send, sleep), NAMES, ({ scope: locked }) => {
          return locked.client.request('PUT', WRITE, {
            body: { name: 'AGENT_KEY', text: 'key' },
            // The guarded client must override a caller that would otherwise retry this write.
            repeatable: true,
          });
        }),
      ).rejects.toThrow(
        outcome === 'network'
          ? 'write answer was lost'
          : `Cloudflare answered PUT ${WRITE} with ${status}`,
      );
      expect(attempts).toBe(1);
      expect(sleep).not.toHaveBeenCalled();
      expect(fake.buckets.has(BUCKET)).toBe(true);
      expect(deletes(fake)).toStrictEqual([]);
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('retained the project lock'));
    },
  );

  it.each(['network', 'server'] as const)(
    'also quarantines a raw object PUT with a %s outcome',
    async (outcome) => {
      const fake = fakeCloudflare();
      const sleep = vi.fn(() => Promise.resolve());
      let attempts = 0;
      const send: typeof fetch = async (input, init) => {
        const request = new Request(input, init);
        if (new URL(request.url).pathname.endsWith(WRITE)) {
          attempts += 1;
          if (outcome === 'network') {
            throw new TypeError('the object answer was lost');
          }
          return envelope(503);
        }
        return fake.fetch(request);
      };
      vi.spyOn(console, 'warn').mockImplementation(() => {
        // Keep the expected warning out of the test output.
      });

      await expect(
        withProjectLock(scope(send, sleep), NAMES, ({ scope: locked }) =>
          locked.client.raw('PUT', WRITE, { body: 'object bytes', repeatable: true }),
        ),
      ).rejects.toThrow(
        outcome === 'network'
          ? 'object answer was lost'
          : `Cloudflare answered PUT ${WRITE} with 503`,
      );
      expect(attempts).toBe(1);
      expect(sleep).not.toHaveBeenCalled();
      expect(fake.buckets.has(BUCKET)).toBe(true);
      expect(deletes(fake)).toStrictEqual([]);
    },
  );

  it('retains the lock and refuses later writes when cleanup swallows an uncertain write', async () => {
    const fake = fakeCloudflare();
    let attempts = 0;
    const send: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname.endsWith(WRITE)) {
        attempts += 1;
        return envelope(503);
      }
      return fake.fetch(request);
    };
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {
      // Keep the expected warning out of the test output.
    });

    await expect(
      withProjectLock(scope(send), NAMES, async ({ scope: locked }) => {
        // Agent-session cleanup warns and returns success after a failed secret rotation.
        try {
          await locked.client.request('PUT', WRITE, { body: { name: 'AGENT_KEY', text: 'key' } });
        } catch {
          // The lock must remember this even though its caller handled the error.
        }

        await expect(
          locked.client.request('PUT', WRITE, { body: { name: 'AGENT_KEY', text: 'another' } }),
        ).rejects.toBeInstanceOf(ProjectWriteUncertainError);

        return 'the deployment is live';
      }),
    ).resolves.toBe('the deployment is live');
    expect(attempts).toBe(1);
    expect(fake.buckets.has(BUCKET)).toBe(true);
    expect(deletes(fake)).toStrictEqual([]);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('retained the project lock'));
  });

  it('takes a key away after an uncertain write all the same, and once', async () => {
    const fake = fakeCloudflare();
    const written: string[] = [];
    const send: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      const { pathname } = new URL(request.url);
      if (request.method === 'PUT') {
        written.push(pathname.slice(pathname.lastIndexOf('/') + 1));
        return envelope(503);
      }
      return fake.fetch(request);
    };
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // Keep the expected warning out of the test output.
    });

    await withProjectLock(scope(send), NAMES, async ({ scope: locked }) => {
      const uploaded = locked.client.request(
        'PUT',
        '/accounts/account-1/workers/scripts/shop-edge',
      );

      await expect(uploaded).rejects.toThrow('refused with 503');

      const revoke = () =>
        putSecret(locked, NAMES.agent, { name: 'AGENT_KEY', text: 'key' }, { revokes: true });

      await expect(revoke()).rejects.toThrow('refused with 503');
      // Its own outcome is unknown too: asked again, it is refused as any other write is.
      await expect(revoke()).rejects.toBeInstanceOf(ProjectWriteUncertainError);
      await expect(
        putSecret(locked, NAMES.agent, { name: 'AGENT_KEY', text: 'key' }),
      ).rejects.toBeInstanceOf(ProjectWriteUncertainError);
    });

    expect(written).toStrictEqual(['shop-edge', 'secrets']);
    expect(fake.buckets.has(BUCKET)).toBe(true);
  });

  it.each([400, 409, 429])(
    'releases after a REST write is explicitly refused with %i',
    async (status) => {
      const fake = fakeCloudflare();
      const sleep = vi.fn(() => Promise.resolve());
      let attempts = 0;
      const send: typeof fetch = async (input, init) => {
        const request = new Request(input, init);
        if (new URL(request.url).pathname.endsWith(WRITE)) {
          attempts += 1;
          return envelope(status);
        }
        return fake.fetch(request);
      };
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => {
        // Keep the expected warning out of the test output.
      });

      await expect(
        withProjectLock(scope(send, sleep), NAMES, ({ scope: locked }) =>
          locked.client.request('PUT', WRITE, { body: {}, repeatable: true }),
        ),
      ).rejects.toThrow(`refused with ${String(status)}`);
      expect(attempts).toBe(1);
      expect(sleep).not.toHaveBeenCalled();
      expect(fake.buckets.has(BUCKET)).toBe(false);
      expect(deletes(fake)).toHaveLength(1);
      expect(warning).not.toHaveBeenCalled();
    },
  );

  it('releases after a read fails without making a write uncertain', async () => {
    const fake = fakeCloudflare();
    const sleep = vi.fn(() => Promise.resolve());
    const send: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      return new URL(request.url).pathname.endsWith(WRITE) ? envelope(503) : fake.fetch(request);
    };
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {
      // Keep the expected warning out of the test output.
    });

    await expect(
      withProjectLock(scope(send, sleep), NAMES, ({ scope: locked }) =>
        locked.client.request('GET', WRITE),
      ),
    ).rejects.toThrow(`Cloudflare answered GET ${WRITE} with 503`);
    expect(fake.buckets.has(BUCKET)).toBe(false);
    expect(deletes(fake)).toHaveLength(1);
    expect(warning).not.toHaveBeenCalled();
  });

  it.each(['network', 'server'] as const)(
    'stops an agent write nothing stages after its first %s failure and retains the lock',
    async (outcome) => {
      const fake = fakeCloudflare();
      let attempts = 0;
      const send: typeof fetch = async (input, init) => {
        const request = new Request(input, init);
        if (new URL(request.url).host === AGENT_URL.host) {
          attempts += 1;
          if (outcome === 'network') {
            throw new TypeError('the agent answer was lost');
          }
          return new Response('the provider could not finish', { status: 503 });
        }
        return fake.fetch(request);
      };
      const sleep = vi.fn(() => Promise.resolve());
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => {
        // Keep the expected warning out of the test output.
      });

      await expect(
        withProjectLock(
          scope(send),
          NAMES,
          ({ fetch: lockedFetch }) => {
            const agent = agentClient({ url: AGENT_URL, key: 'key', fetch: lockedFetch, sleep });
            return agent.call('POST', AGENT_PATHS.purge);
          },
          { fetch: send },
        ),
      ).rejects.toBeInstanceOf(ProjectWriteUncertainError);
      expect(attempts).toBe(1);
      expect(sleep).not.toHaveBeenCalled();
      expect(fake.buckets.has(BUCKET)).toBe(true);
      expect(deletes(fake)).toStrictEqual([]);
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('retained the project lock'));
    },
  );

  describe('a failed agent write', () => {
    it.each([
      ['Cloudflare answers a 500 for an agent not there yet', absent],
      ['the agent answers a 500, failed by what it is bound to', failed],
      ['Cloudflare answers a 503', unavailable],
      ['the answer is lost', lost],
    ])('is made again where %s, and releases the lock once taken', async (_, answer) => {
      const { fake, send, attempts } = answered([answer, answer, taken]);
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => {
        // Told that an answer was lost, and no more than that.
      });

      await underLock(send, put);

      expect(attempts()).toBe(3);
      expect(fake.buckets.has(BUCKET)).toBe(false);
      expect(warning).not.toHaveBeenCalledWith(expect.stringContaining('retained'));
    });

    it.each([
      ['a purge', AGENT_PATHS.purge],
      ["a scope's retirement", AGENT_PATHS.retireScope],
    ])('is not made again for %s, whose outcome stays unknown', async (_, route) => {
      const { fake, send, attempts } = answered([failed, taken]);
      vi.spyOn(console, 'warn').mockImplementation(() => {
        // Keep the expected warning out of the test output.
      });

      await expect(underLock(send, (agent) => agent.call('POST', route))).rejects.toBeInstanceOf(
        ProjectWriteUncertainError,
      );
      expect(attempts()).toBe(1);
      expect(fake.buckets.has(BUCKET)).toBe(true);
    });

    it.each([
      ['a seed of the cache', AGENT_PATHS.seedScope],
      ['the World told that runs may start on a deployment', AGENT_PATHS.registerDeployment],
      ['the World told which deployment is live', AGENT_PATHS.makeDeploymentLive],
      ['the World told that no more runs may start on one', AGENT_PATHS.retireDeployment],
    ])('is made again for %s', async (_, route) => {
      const { fake, send, attempts } = answered([failed, taken]);

      await underLock(send, (agent) => agent.call('POST', route, { body: '{}' }));

      expect(attempts()).toBe(2);
      expect(fake.buckets.has(BUCKET)).toBe(false);
    });

    it.each([
      ['Cloudflare never stops: it may answer for an agent that began', absent, /no such Worker/u],
      ['no attempt is answered', lost, /blobs\/example: read ECONNRESET/u],
    ])('retains the lock where %s', async (_, answer, why) => {
      const { fake, send } = answered([answer]);
      vi.spyOn(console, 'warn').mockImplementation(() => {
        // Keep the expected warning out of the test output.
      });

      await expect(underLock(send, put)).rejects.toThrow(why);
      expect(fake.buckets.has(BUCKET)).toBe(true);
    });

    it('retains the lock where the agent never took it, whatever another call was answered', async () => {
      const { fake, send } = answered([
        ...Array.from({ length: FAILED_WAIT_MS / KEY_POLL_MS + 1 }, () => failed),
        taken,
      ]);
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => {
        // Keep the expected warning out of the test output.
      });

      await underLock(send, async (agent) => {
        await expect(put(agent)).rejects.toThrow('the bucket is not there');

        await put(agent);
      });

      expect(fake.buckets.has(BUCKET)).toBe(true);
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('retained the project lock'));
    });
  });

  it('keeps the missing-blobs POST read-only, including its normal retries and failed result', async () => {
    const fake = fakeCloudflare();
    let attempts = 0;
    const observed: { method: string; pathname: string }[] = [];
    const send: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      if (new URL(request.url).host === AGENT_URL.host) {
        observed.push({ method: request.method, pathname: new URL(request.url).pathname });
        attempts += 1;
        return new Response('the read failed', { status: 503 });
      }
      return fake.fetch(request);
    };
    const sleep = vi.fn(() => Promise.resolve());
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {
      // Keep the expected warning out of the test output.
    });

    await expect(
      withProjectLock(
        scope(send),
        NAMES,
        ({ fetch: lockedFetch }) => {
          const agent = agentClient({ url: AGENT_URL, key: 'key', fetch: lockedFetch, sleep });
          return agent.call('POST', AGENT_PATHS.missing, { body: JSON.stringify({ keys: [] }) });
        },
        { fetch: send },
      ),
    ).rejects.toThrow(/the deploy agent answered 503/u);
    expect(attempts).toBe(4);
    expect(observed).toStrictEqual(
      Array.from({ length: 4 }, () => ({ method: 'POST', pathname: AGENT_PATHS.missing })),
    );
    expect(sleep).toHaveBeenCalledTimes(3);
    expect(fake.buckets.has(BUCKET)).toBe(false);
    expect(deletes(fake)).toHaveLength(1);
    expect(warning).not.toHaveBeenCalled();
  });

  it('releases the lock after a write the credentials gave no token for, since none was sent', async () => {
    const fake = fakeCloudflare();
    let expired = false;
    let ms = 0;
    const locked = {
      client: createCloudflareClient({
        apiToken: () => {
          return expired
            ? Promise.reject(new Error('the cf login has expired'))
            : Promise.resolve('token');
        },
        fetch: fake.fetch,
        sleep: (waited) => {
          ms += waited;
          return Promise.resolve();
        },
        now: () => ms,
      }),
      accountId: 'account-1',
    };
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {
      // Keep the expected warning out of the test output.
    });

    await expect(
      withProjectLock(locked, NAMES, async ({ scope: held }) => {
        expired = true;
        try {
          await held.client.request('PUT', WRITE, { body: { name: 'AGENT_KEY', text: 'key' } });
        } finally {
          expired = false;
        }
      }),
    ).rejects.toThrow(`PUT ${WRITE} failed: the cf login has expired`);
    expect(fake.buckets.has(BUCKET)).toBe(false);
    expect(warning).toHaveBeenCalledExactlyOnceWith(
      'upwind: the cf login has expired; trying again',
    );
  });
});

const FOREVER = Array.from({ length: 1000 }, () => cut);

describe('a Function that is uploaded again', () => {
  const SCRIPT = '/accounts/account-1/workers/scripts/shop-app';

  const upload = (account: Parameters<typeof withProjectLock>[0]): Promise<unknown> => {
    return withProjectLock(account, NAMES, ({ scope: locked }) =>
      locked.client.request('PUT', SCRIPT, { body: 'code', repeatable: true, staged: true }),
    );
  };

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // Keep the expected warnings out of the test output.
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['the answer to one was lost', lost],
    ['one was answered a 503', () => envelope(503)],
  ])('keeps the lock where %s, and all after it are refused', async (_, first) => {
    const { fake, account } = failing(SCRIPT, [first, refused, refused, refused, refused]);

    await expect(upload(account)).rejects.toMatchObject({ status: 429 });
    expect(fake.buckets.has(BUCKET)).toBe(true);
  });

  it('keeps nothing locked where it was refused, and then could not be delivered', async () => {
    const { fake, account } = failing(SCRIPT, [refused, ...FOREVER]);

    await expect(upload(account)).rejects.toBeInstanceOf(UndeliveredError);
    expect(fake.buckets.has(BUCKET)).toBe(false);
  });
});

describe('a write its server cannot have had all of', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // Read below.
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('was not made to the account, and keeps nothing locked', async () => {
    const { fake, account } = failing(WRITE, FOREVER);

    await expect(
      withProjectLock(account, NAMES, ({ scope: locked }) =>
        locked.client.request('PUT', WRITE, { body: { name: 'AGENT_KEY', text: 'key' } }),
      ),
    ).rejects.toBeInstanceOf(UndeliveredError);
    expect(fake.buckets.has(BUCKET)).toBe(false);
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('trying again'));
  });

  it('was not made to the agent, whatever it does, and keeps nothing locked', async () => {
    const { fake, send } = answered([cut]);

    await expect(underLock(send, (agent) => agent.call('POST', AGENT_PATHS.purge))).rejects.toThrow(
      /did not answer POST \/v1\/purge: the connection broke off after 1\.2 of 3\.4 MB/u,
    );
    expect(fake.buckets.has(BUCKET)).toBe(false);
    expect(console.warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('trying again'));
  });

  it('locked nothing where it was the one that locks, and leaves nothing to unlock', async () => {
    const { fake, account } = failing('/r2/buckets', FOREVER);
    const run = vi.fn(() => Promise.resolve('done'));

    await expect(withProjectLock(account, NAMES, run)).rejects.toThrow(
      /^POST \/accounts\/account-1\/r2\/buckets failed: the connection broke off after 1\.2 of 3\.4 MB$/u,
    );
    expect(run).not.toHaveBeenCalled();
    expect(fake.requests).toStrictEqual([]);
  });

  it('is made again until it is, the one that unlocks among them', async () => {
    const { fake, account } = failing(`/${BUCKET}`, [cut, cut]);

    await expect(withProjectLock(account, NAMES, () => Promise.resolve('live'))).resolves.toBe(
      'live',
    );
    expect(fake.buckets.has(BUCKET)).toBe(false);
  });
});
