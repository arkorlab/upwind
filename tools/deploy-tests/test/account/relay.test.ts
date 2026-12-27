import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Budget } from '../../src/account/budget.ts';
import { type CanaryOptions, PAGE, runCanary } from '../../src/account/canary.ts';
import { NO_TOKEN, PLACEHOLDER_ACCOUNT, relayClient } from '../../src/account/client.ts';
import { type Ask, asker, emptyTally, json, resultOf } from '../../src/account/cloudflare.ts';
import { Ledger } from '../../src/account/ledger.ts';
import { mintAppName, routeOf, STALE_MS } from '../../src/account/names.ts';
import { Relay } from '../../src/account/relay.ts';
import { clear, readPlace, survey } from '../../src/account/survey.ts';
import type { Place } from '../../src/account/teardown.ts';
import { FAKE_ACCOUNT, FAKE_DOMAIN, FAKE_TOKEN, FakeAccount, heldBy } from './fake-account.ts';
import { FAKE_URL_HEADER } from './fake-network.ts';

const RUN = '20123456789';

/** The canary of a run whose domain answers with this, on a clock a minute further at each look. */
function canaryOn({ ask, place }: Bench, answer: () => Response): CanaryOptions {
  let now = Date.now();
  return {
    ask,
    place,
    ledger: new Ledger(RUN),
    domain: FAKE_DOMAIN,
    fetch: vi.fn<typeof fetch>().mockImplementation(() => {
      const response = answer();
      return Promise.resolve(response);
    }),
    wait: vi.fn<(ms: number) => Promise<unknown>>(),
    now: () => {
      now += 60_000;
      return now;
    },
  };
}

/** What a run asks of the account with the token, and the relay in front of it. */
interface Bench {
  readonly account: FakeAccount;
  readonly ask: Ask;
  readonly place: Place;
  readonly relay: Relay;
  readonly url: URL;
  readonly log: string[];
}

async function benchOn(account: FakeAccount, token = FAKE_TOKEN): Promise<Bench> {
  const budget = new Budget({ limit: 1000 });
  const tally = emptyTally();
  const ask = asker({ token, budget, tally, base: account.api });
  const { place, zone, subdomain } = await readPlace(
    asker({ token: FAKE_TOKEN, budget, tally: emptyTally(), base: account.api }),
    FAKE_ACCOUNT,
    FAKE_DOMAIN,
  );
  const log: string[] = [];
  const relay = new Relay({
    ask,
    budget,
    tally,
    ledger: new Ledger(RUN),
    account: FAKE_ACCOUNT,
    zone,
    subdomain,
    domain: FAKE_DOMAIN,
    log: (line) => {
      log.push(line);
    },
    emptyingMs: 0,
  });
  relay.server.listen(0, '127.0.0.1');
  await once(relay.server, 'listening');
  const { port } = relay.server.address() as AddressInfo;
  return { account, ask, place, relay, url: new URL(`http://127.0.0.1:${String(port)}`), log };
}

/** A request to the API as a CLI makes one: at the relay, with the token it was given. */
async function cli(url: URL, method: string, path: string, body?: BodyInit): Promise<Response> {
  return fetch(new URL(`/client/v4${path}`, url), {
    method,
    headers: { authorization: `Bearer ${NO_TOKEN}` },
    body: body ?? null,
  });
}

function own(path: string): string {
  return `/accounts/${PLACEHOLDER_ACCOUNT}${path}`;
}

function workerOf(bindings: readonly unknown[] = []): FormData {
  const form = new FormData();
  const metadata = { main_module: 'index.js', compatibility_date: '2026-12-01', bindings };
  form.set('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  const code = new Blob(['export default {}'], { type: 'application/javascript+module' });
  form.set('index.js', code, 'index.js');
  return form;
}

describe('the relay, and the jobs that hold the token', () => {
  let account: FakeAccount;
  let bench: Bench;

  beforeEach(async () => {
    account = await new FakeAccount().listen();
    bench = await benchOn(account);
  });

  afterEach(async () => {
    bench.relay.server.closeAllConnections();
    bench.relay.server.close();
    await account.close();
  });

  it('deploys an application under a name of its own, and takes it down', async () => {
    const client = relayClient(bench.url);
    const { name, host } = await client.claim();

    expect(host).toBe(`${name}.${FAKE_DOMAIN}`);

    await client.admitted(name, 20, undefined);
    await client.createBucket(`${name}-cache`);
    const title = JSON.stringify({ title: `${name}-vinext-kv-cache` });
    const namespace = await cli(bench.url, 'POST', own('/storage/kv/namespaces'), title);
    const { result } = (await namespace.json()) as { result: { id: string } };
    const worker = workerOf([
      { type: 'kv_namespace', name: 'KV', namespace_id: result.id },
      { type: 'r2_bucket', name: 'R2', bucket_name: `${name}-cache` },
    ]);
    const uploaded = await cli(bench.url, 'PUT', own(`/workers/scripts/${name}`), worker);

    expect(uploaded.status).toBe(200);

    await client.route(name, name);

    expect(heldBy(account)).toStrictEqual([
      `${host}/*`,
      name,
      `${name}-vinext-kv-cache`,
      `${name}-cache`,
    ]);

    await client.release(name);

    expect(heldBy(account)).toStrictEqual([]);
    await expect(bench.relay.finish(0)).resolves.toMatchObject({
      applications: 1,
      refused: [],
      forbidden: [],
      left: [],
    });
  });

  it('deletes what is still there as it ends', async () => {
    const client = relayClient(bench.url);
    const { name } = await client.claim();
    await cli(bench.url, 'PUT', own(`/workers/scripts/${name}`), workerOf());
    await client.createBucket(`${name}-cache`);
    await client.route(name, name);

    await expect(bench.relay.finish(0)).resolves.toMatchObject({ left: [] });
    expect(heldBy(account)).toStrictEqual([]);
  });

  it('deletes a Worker whose upload was still under way, however late it is there', async () => {
    const client = relayClient(bench.url);
    const { name } = await client.claim();
    const held = Promise.withResolvers<undefined>();
    const arrived = Promise.withResolvers<undefined>();
    account.onRequest = async (request) => {
      if (request.startsWith('PUT ')) {
        arrived.resolve(undefined);
        await held.promise;
      }
    };
    const uploading = cli(bench.url, 'PUT', own(`/workers/scripts/${name}`), workerOf());
    await arrived.promise;
    const over = bench.relay.finish(0);

    await expect(client.claim()).rejects.toThrow('the job is over');

    held.resolve(undefined);
    await uploading;

    await expect(over).resolves.toMatchObject({ left: [] });
    expect(heldBy(account)).toStrictEqual([]);
  });

  it('makes nothing more for an application that is being deleted, and calls that no fault', async () => {
    const client = relayClient(bench.url);
    const { name } = await client.claim();
    const path = own(`/workers/scripts/${name}`);
    await cli(bench.url, 'PUT', path, workerOf());
    const held = Promise.withResolvers<undefined>();
    const arrived = Promise.withResolvers<undefined>();
    account.onRequest = async (request) => {
      if (request.startsWith('DELETE ')) {
        arrived.resolve(undefined);
        await held.promise;
      }
    };
    const releasing = client.release(name);
    await arrived.promise;
    const late = await cli(bench.url, 'PUT', path, workerOf());

    expect(late.status).toBe(503);
    await expect(client.createBucket(`${name}-cache`)).rejects.toThrow('being deleted');
    await expect(client.route(name, name)).rejects.toThrow('being deleted');

    held.resolve(undefined);
    await releasing;

    expect(heldBy(account)).toStrictEqual([]);
    await expect(bench.relay.finish(0)).resolves.toMatchObject({ refused: [], left: [] });
  });

  it('deletes what was made without its answer ever coming back', async () => {
    const client = relayClient(bench.url);
    const { name } = await client.claim();
    await cli(bench.url, 'PUT', own(`/workers/scripts/${name}`), workerOf());
    account.losesAnswerTo = (request) => request.startsWith('POST ');
    const title = JSON.stringify({ title: `${name}-vinext-kv-cache` });
    const namespace = await cli(bench.url, 'POST', own('/storage/kv/namespaces'), title);

    expect(namespace.status).toBe(502);
    await expect(client.route(name, name)).rejects.toThrow('could not');
    expect(heldBy(account)).toHaveLength(3);

    await client.release(name);

    expect(heldBy(account)).toStrictEqual([]);
  });

  it.each([
    ['PUT', own('/workers/scripts/www')],
    ['DELETE', own('/workers/scripts/www')],
    ['GET', own('/workers/scripts/www/settings')],
    ['GET', own(`/workers/scripts/${mintAppName(RUN)}`)],
    ['DELETE', own('/storage/kv/namespaces/0123456789abcdef0123456789abcdef')],
    ['DELETE', own('/r2/buckets/backups')],
    ['GET', own('/r2/buckets/backups/objects/key')],
    ['GET', own('/images/v1')],
    ['GET', own('/tokens')],
    ['PUT', own('/workers/domains')],
    ['GET', '/user/tokens'],
    ['GET', '/zones'],
    ['GET', `/accounts/${FAKE_ACCOUNT}/workers/scripts`],
    ['GET', own('/workers/scripts/%2e%2e%2f%2e%2e/settings')],
    ['POST', own('/workers/assets/upload/a%2F..%2F..')],
  ])('refuses %s %s, and says so of the run', async (method, path) => {
    const response = await cli(bench.url, method, path);

    expect(response.status).toBe(403);

    const { refused } = await bench.relay.finish(0);

    expect(refused).toHaveLength(1);
    expect(refused[0]?.split(' ', 1)).toStrictEqual([method]);
  });

  it('refuses a Worker bound to what is not its own, before anything is asked', async () => {
    const { name } = await relayClient(bench.url).claim();
    const before = account.cloudflare.requests.length;
    const worker = workerOf([{ type: 'images', name: 'IMAGES' }]);
    const response = await cli(bench.url, 'PUT', own(`/workers/scripts/${name}`), worker);

    expect(response.status).toBe(403);
    expect(account.cloudflare.requests).toHaveLength(before);
    expect(account.cloudflare.scripts.size).toBe(0);
  });

  it("refuses a Worker bound to another application's stores, and lets a preview fill any", async () => {
    const client = relayClient(bench.url);
    const { name } = await client.claim();
    const { name: other } = await client.claim();
    await client.createBucket(`${other}-cache`);
    const bindings = [{ type: 'r2_bucket', name: 'R2', bucket_name: `${other}-cache` }];
    const path = own(`/workers/scripts/${name}`);
    const response = await cli(bench.url, 'PUT', path, workerOf(bindings));

    expect(response.status).toBe(403);

    const populate = own('/workers/scripts/open-next-cache-populate/edge-preview');
    const preview = await cli(bench.url, 'POST', populate, workerOf(bindings));

    expect(preview.status).toBe(200);
    expect(account.previews).toMatchObject([{ bindings }]);
  });

  it('lists what the job made, and nothing else the account has', async () => {
    await resultOf(bench.ask, 'PUT', `${bench.place.account}/workers/scripts/www`, {
      body: workerOf(),
    });
    const { name } = await relayClient(bench.url).claim();
    await cli(bench.url, 'PUT', own(`/workers/scripts/${name}`), workerOf());
    const listed = (await (await cli(bench.url, 'GET', own('/workers/scripts'))).json()) as {
      result: { id: string }[];
    };

    expect(listed.result.map(({ id }) => id)).toStrictEqual([name]);
    expect(account.cloudflare.scripts.has('www')).toBe(true);
  });

  it("gives a route to a Worker of the application's alone", async () => {
    const client = relayClient(bench.url);
    const { name } = await client.claim();

    await expect(client.route(name, 'www')).rejects.toThrow('goes to a Worker');
    await expect(client.route('www', 'www')).rejects.toThrow('not an application');
    expect(account.routes.size).toBe(0);
    await expect(bench.relay.finish(0)).resolves.toMatchObject({
      refused: [
        "the hook's route: a route goes to a Worker of the application",
        "the hook's route: not an application of this job",
      ],
    });
  });

  it('says of the run what the token may not do', async () => {
    bench.relay.server.close();
    bench = await benchOn(account, 'a-token-without-the-permission');
    const { name } = await relayClient(bench.url).claim();
    const response = await cli(bench.url, 'GET', own(`/workers/scripts/${name}/settings`));

    expect(response.status).toBe(401);

    const { forbidden } = await bench.relay.finish(0);

    expect(forbidden).toStrictEqual([`GET /workers/scripts/${name}/settings`]);
  });

  it("tells a CLI neither the account's id nor the token", async () => {
    const accounts = await (await cli(bench.url, 'GET', '/accounts')).text();

    expect(accounts).toContain(PLACEHOLDER_ACCOUNT);
    expect(accounts).not.toContain(FAKE_ACCOUNT);
    expect(bench.log.join('\n')).not.toContain(FAKE_TOKEN);
  });

  it('clean up what their reach says, and leave everything else of the account', async () => {
    const { ask, place } = bench;
    const now = Date.now();
    const mine = mintAppName(RUN, now);
    const old = mintAppName('111', now - STALE_MS - 7_200_000);
    const recent = mintAppName('222', now);
    for (const name of ['www', mine, old, recent]) {
      const body = workerOf();
      await resultOf(ask, 'PUT', `${place.account}/workers/scripts/${name}`, { body });
      const route = json({ pattern: routeOf(name, FAKE_DOMAIN), script: name });
      await resultOf(ask, 'POST', `${place.zone}/workers/routes`, route);
      await resultOf(ask, 'POST', `${place.account}/r2/buckets`, json({ name: `${name}-cache` }));
    }
    const options = {
      ask,
      place,
      domain: FAKE_DOMAIN,
      log: vi.fn<(line: string) => void>(),
      emptyingMs: 0,
      wait: vi.fn<(ms: number) => Promise<unknown>>(),
    };
    const kept = (names: readonly string[]): string[] => {
      const buckets = names.map((name) => `${name}-cache`);
      return [...names.map((name) => routeOf(name, FAKE_DOMAIN)), ...names, ...buckets];
    };
    const swept = await clear({ ...options, reach: { runId: '333', stale: true, now } });

    expect(swept).toStrictEqual([]);
    expect(heldBy(account)).toStrictEqual(kept(['www', mine, recent]));

    await clear({ ...options, reach: { runId: RUN, stale: false, now } });

    expect(heldBy(account)).toStrictEqual(kept(['www', recent]));
    await expect(survey(ask, place, FAKE_DOMAIN)).resolves.toMatchObject({ scripts: 2, routes: 2 });
  });

  it('leave nothing of the canary, whether the domain answers or not', async () => {
    await expect(
      runCanary(canaryOn(bench, () => new Response('', { status: 522 }))),
    ).rejects.toThrow('status 522');
    expect(heldBy(account)).toStrictEqual([]);
    await expect(runCanary(canaryOn(bench, () => new Response('<html>rewritten')))).rejects.toThrow(
      'rewrites the HTML',
    );
    expect(heldBy(account)).toStrictEqual([]);
  });

  it('pass where the canary comes back as its Worker returned it', async () => {
    await expect(runCanary(canaryOn(bench, () => new Response(PAGE)))).resolves.toBeUndefined();
    expect(account.routed).toHaveLength(1);
    expect(heldBy(account)).toStrictEqual([]);
  });

  it('are tried on an account that serves nothing without a route', async () => {
    const asked = await fetch(account.origin, {
      headers: { [FAKE_URL_HEADER]: `https://nothing.${FAKE_DOMAIN}/` },
    });

    expect(asked.status).toBeGreaterThanOrEqual(400);
  });
});
