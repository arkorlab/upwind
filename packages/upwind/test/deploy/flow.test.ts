import { createId } from '@stayingupwind/core/util';
import { seedScopeOf } from '@stayingupwind/deploy/cache-seed';
import { bundleObjectKey } from '@stayingupwind/host/storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { agentTakesKey } from '../../src/deploy/agent-client.ts';
import { type AgentInput, type AgentSession, openAgent } from '../../src/deploy/agent-session.ts';
import { createCloudflareClient } from '../../src/deploy/cloudflare/client.ts';
import { runDeploy } from '../../src/deploy/command.ts';
import type { DeploySettings } from '../../src/deploy/config.ts';
import { UndeliveredError } from '../../src/deploy/deploy-fetch.ts';
import { type DeployOutcome, deployToAccount } from '../../src/deploy/deploy-run.ts';
import { functionScriptName, projectNames } from '../../src/deploy/names.ts';
import { preflight } from '../../src/deploy/preflight.ts';
import { projectLockBucket } from '../../src/deploy/project-lock.ts';
import { shippedWorkers } from '../../src/deploy/shipped.ts';
import { remoteTarget } from '../../src/deploy/target.ts';
import {
  AGENT_PATHS,
  AGENT_RETIRES,
  AGENT_SEEDS,
  READINESS_PATH,
} from '../../src/deploy/workers/protocol.ts';
import { finishJson, resetJsonOutput, startJsonOutput } from '../../src/output.ts';
import { bundleOf, deployableFunction, projectDir, writeBundle } from './bundle.ts';
import { LONG_AGO, ofALaterRelease, uploadVersion } from './edge-history.ts';
import { fakeCloudflare, textBindings } from './fake-cloudflare.ts';
import {
  buildIn,
  deployableProject,
  deployOptions,
  type LiveAccount,
  liveAccount,
  ownerMarkOf,
  ownWorker,
  scriptOn,
  servedBy,
  sorted,
  writeOwnerMarkOf,
} from './live-account.ts';
import { agentOf } from './workers/stack.ts';

/**
 * `upwind deploy` from end to end: a build made live on an account that answers as Cloudflare's
 * does, with the agent and the cache authority running as uploaded (`live-account.ts`).
 */

// Bundled once for the file: every run would bundle the five Workers again otherwise.
vi.mock(import('../../src/deploy/shipped.ts'), async (importOriginal) => {
  const actual = await importOriginal();
  const held: { workers?: ReturnType<typeof actual.shippedWorkers> } = {};
  return {
    ...actual,
    shippedWorkers: () => {
      held.workers ??= actual.shippedWorkers();
      return held.workers;
    },
  };
});

const PROJECT = 'shop';
const NAMES = projectNames(PROJECT);
const OWN_WORKERS = [NAMES.agent, NAMES.cache, NAMES.cacheRead, NAMES.edge, NAMES.prefetch];

/** An account a test deploys to, and what the run said went wrong; set up by each test's hooks. */
interface Suite {
  readonly account: () => LiveAccount;
  readonly errors: () => string[];
  readonly setUp: () => Promise<void>;
  readonly tearDown: () => Promise<void>;
}

function liveSuite(): Suite {
  const held: { account?: LiveAccount; errors: string[] } = { errors: [] };
  return {
    account: () => {
      if (held.account === undefined) {
        throw new Error('no account yet');
      }
      return held.account;
    },
    errors: () => held.errors,
    setUp: async () => {
      held.account = await liveAccount(PROJECT);
      held.errors = [];
      vi.spyOn(console, 'log').mockImplementation(() => {
        // A run says what it does; the tests read the account instead.
      });
      vi.spyOn(console, 'error').mockImplementation((text: string) => {
        held.errors.push(text);
      });
    },
    tearDown: async () => {
      vi.restoreAllMocks();
      await held.account?.dispose();
    },
  };
}

function deploy(account: LiveAccount, dir: string): Promise<number> {
  return runDeploy(deployOptions(dir), account.credentials, account.io);
}

/** The Worker of the deployment's first app Function. */
function appOf(deploymentId: string): string {
  return functionScriptName(PROJECT, deploymentId, 'app');
}

/** The version the edge gives all of its traffic to. */
function liveVersion(account: LiveAccount): string | undefined {
  return scriptOn(account, NAMES.edge).deployments[0]?.versions[0]?.version_id;
}

/**
 * The agent, where the next `count` requests after it next takes a run's key reach a place still
 * running the version from before that run's upload, as one may for a few seconds: one that holds
 * the key it held then, which is no run's, and so refuses theirs. What each refused, in order.
 */
function lagBehind(account: LiveAccount, count: number): readonly string[] {
  const { fake } = account;
  const current = fake.workersDev.get(NAMES.agent);
  if (current === undefined) {
    throw new Error('the agent is not answered on workers.dev');
  }
  const refused: string[] = [];
  let taken = false;
  fake.workersDev.set(NAMES.agent, async (request, version, script) => {
    if (taken && refused.length < count) {
      refused.push(`${request.method} ${new URL(request.url).pathname}`);
      await request.body?.cancel();
      return new Response(null, { status: 401 });
    }
    const answer = await current(request, version, script);
    taken ||= answer.ok;
    return answer;
  });
  return refused;
}

/**
 * The account's requests, where the first of each write breaks off on its way, and the answer to the
 * next is lost where it is one of `staged`. Which those were, by the path each is under.
 */
function breaking(send: typeof fetch, staged: readonly string[]) {
  const asked = new Map<string, number>();
  const lost = new Set<string>();
  const breakingOff: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const write = `${request.method} ${request.url}`;
    const count = (asked.get(write) ?? 0) + 1;
    asked.set(write, count);
    if (count === 1 && request.method !== 'GET') {
      throw new UndeliveredError('the connection broke off after 1.2 of 3.4 MB');
    }
    const response = await send(request);
    const under = staged.find((path) => new URL(request.url).pathname.includes(path));
    if (count === 2 && under !== undefined) {
      lost.add(under);
      throw new Error('read ECONNRESET');
    }
    return response;
  };
  return { send: breakingOff, lost };
}

describe('`upwind deploy` to an account', () => {
  const { account, errors, setUp, tearDown } = liveSuite();

  beforeEach(setUp, 60_000);

  afterEach(tearDown);

  it('makes the stores and the Workers, and puts a first deployment live', async () => {
    const dir = await deployableProject(PROJECT);
    const { deploymentId } = buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(0);
    expect(errors()).toStrictEqual([]);

    const { fake } = account();
    const mark = await ownerMarkOf(account());

    expect({
      scripts: sorted(fake.scripts.keys()),
      namespaces: sorted([...fake.kv.values()].map((namespace) => namespace.title)),
      marked: sorted(Object.keys(mark?.made ?? {})),
      pending: mark?.pending,
      served: servedBy(account(), NAMES.edge),
    }).toStrictEqual({
      scripts: sorted([...OWN_WORKERS, functionScriptName(PROJECT, deploymentId, 'app')]),
      namespaces: sorted([NAMES.cacheStateTitle, NAMES.edgeStateTitle]),
      marked: sorted([NAMES.cacheStateTitle, NAMES.edgeStateTitle]),
      pending: [],
      served: deploymentId,
    });
  });

  it('reaches the edge and the agent on workers.dev, and nothing else anywhere', async () => {
    const dir = await deployableProject(PROJECT);
    const { deploymentId } = buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(0);

    const reach = (name: string): unknown => scriptOn(account(), name).subdomain;
    const unreached = { enabled: false, previews_enabled: false };

    expect({
      edge: reach(NAMES.edge),
      agent: reach(NAMES.agent),
      cache: reach(NAMES.cache),
      cacheRead: reach(NAMES.cacheRead),
      prefetch: reach(NAMES.prefetch),
      app: reach(functionScriptName(PROJECT, deploymentId, 'app')),
    }).toStrictEqual({
      edge: { enabled: true, previews_enabled: false },
      agent: { enabled: true, previews_enabled: false },
      cache: unreached,
      cacheRead: unreached,
      prefetch: unreached,
      app: unreached,
    });
  });

  it('gives the agent a key nobody holds once the run is over', async () => {
    const dir = await deployableProject(PROJECT);
    buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(0);

    const held = scriptOn(account(), NAMES.agent).secrets.get('AGENT_KEY') ?? '';
    const [used = ''] = account().keys;

    expect(account().keys.size).toBe(1);
    expect(held).not.toBe('');
    expect(held).not.toBe(used);

    const asked = await account().fake.fetch(
      `https://${NAMES.agent}.example.workers.dev/v1/health`,
      { headers: { authorization: `Bearer ${used}` } },
    );

    expect(asked.status).toBe(401);
  });

  it('keeps the deployment live where the agent cannot be given another key', async () => {
    const dir = await deployableProject(PROJECT);
    const { deploymentId } = buildIn(dir);
    const warnings: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((text: string) => {
      warnings.push(text);
    });
    account().fake.fail({ method: 'PUT', path: `/workers/scripts/${NAMES.agent}/secrets` }, 400);

    await expect(deploy(account(), dir)).resolves.toBe(0);
    expect(servedBy(account(), NAMES.edge)).toBe(deploymentId);
    expect(warnings).toContainEqual(
      expect.stringContaining(
        `${NAMES.agent} may still take this run's key, until the next deploy or rollback replaces it`,
      ),
    );
  });

  it('checks the next deployment through its version before switching to it', async () => {
    const dir = await deployableProject(PROJECT);
    buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(0);

    const before = liveVersion(account());
    const { deploymentId } = buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(0);

    const [live, checking] = scriptOn(account(), NAMES.edge).deployments;
    const after = liveVersion(account());

    expect(servedBy(account(), NAMES.edge)).toBe(deploymentId);
    expect(live?.versions).toStrictEqual([{ version_id: after, percentage: 100 }]);
    expect(checking?.versions).toStrictEqual([
      { version_id: before, percentage: 100 },
      { version_id: after, percentage: 0 },
    ]);
    // Asked for by name while it held no traffic, and without a name once it held all of it.
    expect(account().overrides).toContain(`/__upwind/deployment ${NAMES.edge}="${String(after)}"`);
    expect(account().overrides).toContain(`/ ${NAMES.edge}="${String(after)}"`);
    expect(account().overrides.at(-1)).toBe('/__upwind/deployment -');
  });

  it('keeps the live version where the next one fails its checks', async () => {
    const dir = await deployableProject(PROJECT);
    const first = buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(0);

    const before = liveVersion(account());
    account().site = (_, version) =>
      version.id === before ? undefined : new Response('broken', { status: 500 });
    buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(1);
    expect(servedBy(account(), NAMES.edge)).toBe(first.deploymentId);
    expect(scriptOn(account(), NAMES.edge).deployments[0]?.versions).toStrictEqual([
      { version_id: before, percentage: 100 },
    ]);
    expect(errors().join('\n')).toMatch(/failed its checks, and nothing was switched/u);
    expect(errors().join('\n')).toMatch(/\/ was answered with 500/u);
  });

  it('switches nothing where the edge changed while its version was checked', async () => {
    const dir = await deployableProject(PROJECT);
    buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(0);

    const before = liveVersion(account()) ?? '';
    account().site = (request) => {
      // Somebody else gives the live version all of the traffic again, while the check runs.
      if (request.headers.has('cloudflare-workers-version-overrides')) {
        scriptOn(account(), NAMES.edge).deployments.unshift({
          id: 'somebody-else',
          versions: [{ version_id: before, percentage: 100 }],
        });
      }
    };
    buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(1);
    expect(scriptOn(account(), NAMES.edge).deployments[0]?.id).toBe('somebody-else');
    expect(errors().join('\n')).toMatch(/changed while this run checked/u);
  });

  it('puts nothing back where the edge changed while failing checks ran', async () => {
    const dir = await deployableProject(PROJECT);
    buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(0);

    const before = liveVersion(account()) ?? '';
    account().site = (request, version) => {
      if (version.id === before) {
        return;
      }
      // A rollback somebody makes while the new version fails its checks.
      scriptOn(account(), NAMES.edge).deployments.unshift({
        id: 'rolled-back',
        versions: [{ version_id: before, percentage: 100 }],
      });
      return new Response('broken', { status: request.url.endsWith('/') ? 500 : 200 });
    };
    buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(1);
    expect(scriptOn(account(), NAMES.edge).deployments[0]?.id).toBe('rolled-back');
    expect(errors().join('\n')).toMatch(/put nothing back/u);
  });
});

/** The site's own name, routed to the edge as a custom domain attached to it would be. */
const HOSTNAME = 'shop.example.com';

function throughHostname(live: LiveAccount): LiveAccount['io'] {
  return {
    ...live.io,
    fetch: (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (url.hostname !== HOSTNAME) {
        return live.io.fetch(request);
      }
      url.hostname = `${NAMES.edge}.example.workers.dev`;
      return live.io.fetch(new Request(url, request));
    },
  };
}

describe("the edge's reach, as the settings change it", () => {
  const { account, setUp, tearDown } = liveSuite();

  beforeEach(setUp, 60_000);

  afterEach(tearDown);

  /**
   * Deploy one on workers.dev, then the next with `workersDev` off, reached on a hostname — from a
   * checkout of the project of its own, whose settings say so: a process reads a project's once.
   */
  async function offWorkersDev(broken: boolean): Promise<{ code: number; during: boolean[] }> {
    const first = await deployableProject(PROJECT);
    buildIn(first);

    await expect(deploy(account(), first)).resolves.toBe(0);

    const before = liveVersion(account());
    const during: boolean[] = [];
    account().site = (_, version) => {
      during.push(scriptOn(account(), NAMES.edge).subdomain.enabled);
      return broken && version.id !== before ? new Response('broken', { status: 500 }) : undefined;
    };
    const dir = await deployableProject(PROJECT, { workersDev: false, hostnames: [HOSTNAME] });
    buildIn(dir);
    const code = await runDeploy(
      deployOptions(dir),
      account().credentials,
      throughHostname(account()),
    );
    return { code, during };
  }

  it('is narrowed only once the new version has the traffic', async () => {
    const { code, during } = await offWorkersDev(false);

    expect(code).toBe(0);
    // On workers.dev while the version was checked, as the live one was reached there.
    expect(during.length).toBeGreaterThan(0);
    expect(during.every(Boolean)).toBe(true);
    expect(scriptOn(account(), NAMES.edge).subdomain.enabled).toBe(false);
  });

  it('is left as it was where the new version fails its checks', async () => {
    const { code } = await offWorkersDev(true);

    expect(code).toBe(1);
    expect(scriptOn(account(), NAMES.edge).subdomain.enabled).toBe(true);
  });

  it('is narrowed by a run of the live deployment where the run that made it live could not', async () => {
    const first = await deployableProject(PROJECT);
    buildIn(first);

    await expect(deploy(account(), first)).resolves.toBe(0);

    const dir = await deployableProject(PROJECT, { workersDev: false, hostnames: [HOSTNAME] });
    buildIn(dir);
    const again = (): Promise<number> =>
      runDeploy(deployOptions(dir), account().credentials, throughHostname(account()));
    // Refused once, and not asked again: the run warns and ends live, still on workers.dev.
    account().fake.fail({ method: 'POST', path: `/workers/scripts/${NAMES.edge}/subdomain` }, 400);

    await expect(again()).resolves.toBe(0);
    expect(scriptOn(account(), NAMES.edge).subdomain.enabled).toBe(true);

    // The same deployment again: nothing staged or switched, and the narrowing done.
    await expect(again()).resolves.toBe(0);
    expect(scriptOn(account(), NAMES.edge).subdomain.enabled).toBe(false);
  });
});

describe("the edge's Cron Triggers, as the deployments' cron jobs say", () => {
  const { account, errors, setUp, tearDown } = liveSuite();

  beforeEach(setUp, 60_000);

  afterEach(tearDown);

  const JOBS = [
    { path: '/api/tick', schedule: '0 * * * *' },
    { path: '/api/weekly', schedule: '0 9 * * 1' },
    { path: '/api/also-hourly', schedule: '0 */1 * * *' },
  ];

  function triggers(): readonly string[] | undefined {
    return scriptOn(account(), NAMES.edge).schedules;
  }

  it("are set to a deployment's jobs once it is live, Monday written as Cloudflare numbers it", async () => {
    const dir = await deployableProject(PROJECT);
    buildIn(dir, { crons: JOBS });

    await expect(deploy(account(), dir)).resolves.toBe(0);
    expect(errors()).toStrictEqual([]);
    // Two schedules that select the same minutes share one trigger.
    expect(triggers()).toStrictEqual(['0 * * * *', '0 9 * * 2']);
  });

  it('are taken away by a deployment with no jobs', async () => {
    const first = await deployableProject(PROJECT);
    buildIn(first, { crons: JOBS });

    await expect(deploy(account(), first)).resolves.toBe(0);

    const dir = await deployableProject(PROJECT);
    buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(0);
    expect(triggers()).toStrictEqual([]);
  });

  it('are left as they were where the new version fails its checks', async () => {
    const first = await deployableProject(PROJECT);
    buildIn(first, { crons: JOBS });

    await expect(deploy(account(), first)).resolves.toBe(0);

    const before = liveVersion(account());
    account().site = (_, version) =>
      version.id === before ? undefined : new Response('broken', { status: 500 });
    const dir = await deployableProject(PROJECT);
    buildIn(dir, { crons: [{ path: '/api/daily', schedule: '0 0 * * *' }] });

    await expect(deploy(account(), dir)).resolves.toBe(1);
    expect(triggers()).toStrictEqual(['0 * * * *', '0 9 * * 2']);
  });

  it('are set by a run of the live deployment where the run that made it live could not', async () => {
    const dir = await deployableProject(PROJECT);
    const { deploymentId } = buildIn(dir, { crons: JOBS });
    account().fake.fail({ method: 'PUT', path: `/workers/scripts/${NAMES.edge}/schedules` }, 400);

    // Live, and said to have no triggers: the run ends in failure for it.
    await expect(deploy(account(), dir)).resolves.toBe(1);
    expect(servedBy(account(), NAMES.edge)).toBe(deploymentId);
    expect(triggers()).toBeUndefined();
    expect(errors()).toContainEqual(expect.stringMatching(/Cron Triggers were not set/u));

    await expect(deploy(account(), dir)).resolves.toBe(0);
    expect(triggers()).toStrictEqual(['0 * * * *', '0 9 * * 2']);
  });
});

/** What a run opens the agent of the account with, as a deploy does. */
async function agentInput(
  live: LiveAccount,
  send: typeof fetch = live.io.fetch,
): Promise<AgentInput> {
  const scope = {
    client: createCloudflareClient({
      apiToken: 'token',
      fetch: send,
      sleep: live.io.sleep,
    }),
    accountId: 'account-1',
  };
  return {
    scope,
    names: NAMES,
    stores: { bucket: NAMES.artifactsBucket, edgeState: undefined },
    script: (await shippedWorkers()).agent,
    subdomain: 'example',
    mode: 'deploy',
    seeds: [],
    retires: [],
    existing: new Set(),
    withCache: false,
    withWorld: false,
    ...live.io,
  };
}

/** How many times the agent's deployments were read of the account. */
function deploymentReads(live: LiveAccount): number {
  const path = `/workers/scripts/${NAMES.agent}/deployments`;
  return live.fake.requests.filter(
    (request) => request.method === 'GET' && request.path.endsWith(path),
  ).length;
}

describe("a run's key to the agent", () => {
  const { account, errors, setUp, tearDown } = liveSuite();

  beforeEach(setUp, 60_000);

  afterEach(tearDown);

  it('is taken away at its end only while it is still the one the agent takes', async () => {
    const live = account();
    const warnings: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((text: string) => {
      warnings.push(text);
    });
    const input = await agentInput(live);
    const older = await openAgent(input);
    // A newer run sets a key of its own while the older one is still going.
    const newer = await openAgent({ ...input, existing: new Set([NAMES.agent]) });
    const asked = live.fake.workersDevRequests.length;

    // Refused, and not asked again: the agent's deployment is the newer run's now.
    await expect(older.client.call('GET', AGENT_PATHS.health)).rejects.toThrow(
      /another deploy of the project has started/u,
    );
    expect(live.fake.workersDevRequests).toHaveLength(asked + 1);

    await older.close();

    await expect(agentTakesKey(newer.client)).resolves.toBe(true);
    expect(warnings.join('\n')).toMatch(/does not take this run's key/u);

    await newer.close();

    await expect(agentTakesKey(newer.client)).resolves.toBe(false);
  });

  it("is not taken away where another client's upload came between the run's and its read", async () => {
    const live = account();
    const warnings: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((text: string) => {
      warnings.push(text);
    });
    const other: { session?: AgentSession } = {};
    // A client that does not honor the project lock uploads the agent with a key of its own, just
    // after the run's upload and before the run reads which deployment its upload made.
    const send: typeof fetch = async (request, init) => {
      const url = new URL(request instanceof Request ? request.url : String(request));
      if (
        other.session === undefined &&
        url.pathname.endsWith(`/workers/scripts/${NAMES.agent}/deployments`)
      ) {
        other.session = await openAgent({
          ...(await agentInput(live)),
          existing: new Set([NAMES.agent]),
        });
      }
      return live.io.fetch(request, init);
    };

    await expect(openAgent(await agentInput(live, send))).rejects.toThrow(
      /did not answer with this run's key/u,
    );
    expect(warnings.join('\n')).toMatch(/does not take this run's key/u);
    await expect(
      other.session === undefined ? Promise.resolve(false) : agentTakesKey(other.session.client),
    ).resolves.toBe(true);
  });

  it("is not taken away where a key set alone came between the run's upload and its read", async () => {
    const live = account();
    const warnings: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((text: string) => {
      warnings.push(text);
    });
    const theirs = 'o'.repeat(43);
    let set = false;
    // An operator sets the agent's key alone, just after the run's upload: a version and a
    // deployment of their own, which at worst carry over the tag of the upload before them.
    const send: typeof fetch = async (request, init) => {
      const url = new URL(request instanceof Request ? request.url : String(request));
      const script = live.fake.scripts.get(NAMES.agent);
      const [uploaded] = script?.versions ?? [];
      if (
        !set &&
        script !== undefined &&
        uploaded !== undefined &&
        url.pathname.endsWith(`/workers/scripts/${NAMES.agent}/deployments`)
      ) {
        set = true;
        const annotations = { ...uploaded.annotations, 'workers/triggered_by': 'secret' };
        const version = {
          ...uploaded,
          id: 'version-secret',
          number: uploaded.number + 1,
          annotations,
        };
        script.versions.unshift(version);
        script.deployments.unshift({
          id: 'deployment-secret',
          versions: [{ version_id: version.id, percentage: 100 }],
          annotations: { 'workers/triggered_by': 'secret' },
        });
        script.secrets.set('AGENT_KEY', theirs);
      }
      return live.io.fetch(request, init);
    };

    await expect(openAgent(await agentInput(live, send))).rejects.toThrow(
      /did not answer with this run's key/u,
    );
    expect(warnings.join('\n')).toMatch(/does not take this run's key/u);
    expect(scriptOn(live, NAMES.agent).secrets.get('AGENT_KEY')).toBe(theirs);
  });

  it('is kept through a refusal from a place the upload has not reached yet', async () => {
    const first = await deployableProject(PROJECT);
    buildIn(first);

    await expect(deploy(account(), first)).resolves.toBe(0);

    const dir = await deployableProject(PROJECT);
    const { deploymentId } = buildIn(dir);
    // One run alone: a 401 can only be a place still running the agent the first run left.
    const refused = lagBehind(account(), 2);

    await expect(deploy(account(), dir)).resolves.toBe(0);
    expect(errors()).toStrictEqual([]);
    expect(refused).toHaveLength(2);
    expect(servedBy(account(), NAMES.edge)).toBe(deploymentId);
  });

  it('is confirmed of the account once for the refusals one place gives together', async () => {
    const live = account();
    const session = await openAgent(await agentInput(live));
    const refused = lagBehind(live, 3);

    await expect(session.client.call('GET', AGENT_PATHS.health)).resolves.toBeDefined();

    const read = deploymentReads(live);
    const answers = await Promise.all(
      [1, 2, 3].map(() => session.client.call('GET', AGENT_PATHS.health)),
    );

    expect(answers.map((answer) => answer?.status)).toStrictEqual([204, 204, 204]);
    expect(refused).toHaveLength(3);
    expect(deploymentReads(live)).toBe(read + 1);

    await session.close();
  });

  it('is good for the deployment its run makes, and for no other', async () => {
    const first = await deployableProject(PROJECT);
    const live = buildIn(first).deploymentId;

    await expect(deploy(account(), first)).resolves.toBe(0);

    const dir = await deployableProject(PROJECT);
    const { deploymentId } = buildIn(dir);
    const { fake } = account();
    const agent = fake.workersDev.get(NAMES.agent);
    const tried: Record<string, number> = {};
    // The run's key, tried on the deployment that is live as the run stages its own.
    fake.workersDev.set(NAMES.agent, async (request, version, script) => {
      const url = new URL(request.url);
      const authorization = request.headers.get('authorization') ?? '';
      const attempt = async (method: string, path: string, body: unknown): Promise<void> => {
        const answer = await agent?.(
          new Request(new URL(path, url), {
            method,
            headers: { authorization },
            body: JSON.stringify(body),
          }),
          version,
          script,
        );
        tried[`${method} ${path}`] = answer?.status ?? 0;
      };
      if (url.pathname === AGENT_PATHS.seedScope) {
        const { scope } = (await request.clone().json()) as {
          readonly scope: Record<string, unknown>;
        };
        const kept = encodeURIComponent(bundleObjectKey(PROJECT, live));
        await attempt('POST', AGENT_PATHS.seedScope, { scope: { ...scope, scopeId: live } });
        await attempt('POST', AGENT_PATHS.seedEntries, {
          scopeId: live,
          batchIndex: 0,
          entries: [],
        });
        await attempt('POST', AGENT_PATHS.retireScope, { scopeId: live, reason: 'a test' });
        await attempt('PUT', `${AGENT_PATHS.blob}${kept}`, {});
      }
      return (await agent?.(request, version, script)) ?? new Response(null, { status: 500 });
    });

    await expect(deploy(account(), dir)).resolves.toBe(0);
    expect(errors()).toStrictEqual([]);
    expect(servedBy(account(), NAMES.edge)).toBe(deploymentId);
    expect(tried).toStrictEqual({
      [`POST ${AGENT_PATHS.seedScope}`]: 403,
      [`POST ${AGENT_PATHS.seedEntries}`]: 403,
      [`POST ${AGENT_PATHS.retireScope}`]: 403,
      [`PUT ${AGENT_PATHS.blob}${encodeURIComponent(bundleObjectKey(PROJECT, live))}`]: 403,
    });
  });

  it('is good for as many deployments as the run names, in bindings small enough for each', async () => {
    const live = account();
    const retires = Array.from({ length: 400 }, () => createId('dpl'));
    const session = await openAgent({ ...(await agentInput(live)), retires });
    const [version] = scriptOn(live, NAMES.agent).versions;
    const bound = version === undefined ? {} : textBindings(version);

    expect(Object.keys(bound)).toStrictEqual([
      'AGENT_MODE',
      AGENT_RETIRES,
      `${AGENT_RETIRES}_2`,
      `${AGENT_RETIRES}_3`,
    ]);

    // What Cloudflare holds of one variable: 5 KiB.
    for (const text of Object.values(bound)) {
      expect(Buffer.byteLength(text)).toBeLessThanOrEqual(5 * 1024);
    }

    const { cache } = remoteTarget(session.client, '/nowhere');

    for (const scopeId of [retires[0], retires.at(-1)]) {
      await expect(
        cache.retireScope({ scopeId: String(scopeId), reason: 'a test' }),
      ).resolves.toMatchObject({ kind: expect.any(String) as string });
    }

    await session.close();
  });

  it('is given up where a place the upload has not reached refuses it for longer than a new key may take', async () => {
    const first = await deployableProject(PROJECT);
    buildIn(first);

    await expect(deploy(account(), first)).resolves.toBe(0);

    const dir = await deployableProject(PROJECT);
    buildIn(dir);
    const before = liveVersion(account());
    lagBehind(account(), Infinity);

    await expect(deploy(account(), dir)).rejects.toThrow(
      "after 120 s, though its live deployment is this run's upload",
    );
    expect(liveVersion(account())).toBe(before);
  });
});

describe('what a deploy lets go of through its agent', () => {
  const { account, errors, setUp, tearDown } = liveSuite();

  beforeEach(setUp, 60_000);

  afterEach(tearDown);

  /** A deployment of a project of its own, made and live, and the next made live as told. */
  async function deployed(keep?: number): Promise<string> {
    const dir = await deployableProject(PROJECT);
    const { deploymentId } = buildIn(dir);

    await expect(
      runDeploy(deployOptions(dir, { keep }), account().credentials, account().io),
    ).resolves.toBe(0);

    return deploymentId;
  }

  /** What a seed of the deployment's scope is answered with: a retired one refuses it. */
  async function seedAgain(deploymentId: string): Promise<string> {
    const agent = await agentOf(account().stack, { [AGENT_SEEDS]: deploymentId });
    const { cache } = remoteTarget(agent, '/nowhere');
    const { kind } = await cache.seedScope({
      scope: seedScopeOf({
        deploymentId,
        projectId: PROJECT,
        environment: 'production',
        buildId: 'build',
        owner: 'account-1',
      }),
    });
    return kind;
  }

  it('is the deployment live before it, where none is kept', async () => {
    const before = await deployed();
    await deployed(0);

    expect(errors()).toStrictEqual([]);
    expect(account().fake.scripts.has(appOf(before))).toBe(false);
    await expect(seedAgain(before)).resolves.toBe('conflict');
  });

  it('is not the deployment live before it, where any is kept: the next deploy has that', async () => {
    const said: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((text: string) => {
      said.push(text);
    });
    const broken = await deployed();
    const { fake } = account();
    const middleware = functionScriptName(PROJECT, broken, 'mw');
    // One of its two Functions deleted by hand: nothing to go back to, and so nothing to keep.
    uploadVersion(fake, middleware, { tag: broken, createdOn: LONG_AGO });
    fake.scripts.delete(appOf(broken));
    await deployed();

    expect(said).toContain(
      `upwind: left the Functions of ${broken} to the next deploy: live when this one began`,
    );
    expect(fake.scripts.has(middleware)).toBe(true);

    await deployed();

    expect(said).toContain(`upwind: deleted the Functions of ${broken}`);
    expect(fake.scripts.has(middleware)).toBe(false);
    await expect(seedAgain(broken)).resolves.toBe('conflict');
  });

  it('is no deployment a later release made, whatever is kept: it is said to be left', async () => {
    const said: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((text: string) => {
      said.push(text);
    });
    const newer = await deployed();
    ofALaterRelease(scriptOn(account(), NAMES.edge).versions[0]);
    await deployed();
    await deployed(0);

    expect(errors()).toStrictEqual([]);
    expect(said).toContain(
      `upwind: left ${newer} alone: the edge's version for each holds no pointer this version of upwind can read, as where a newer one deployed it`,
    );
    expect(account().fake.scripts.has(appOf(newer))).toBe(true);
    await expect(seedAgain(newer)).resolves.toBe('already-seeded');
  });
});

describe('`upwind deploy` stopped part way, and run again', () => {
  const { account, errors, setUp, tearDown } = liveSuite();

  beforeEach(setUp, 60_000);

  afterEach(tearDown);

  it.each([
    ['a Function', (deploymentId: string) => functionScriptName(PROJECT, deploymentId, 'app')],
    ['the edge', () => NAMES.edge],
    ['the cache', () => NAMES.cache],
  ])('ends where an uninterrupted run would when stopped at %s', async (_, scriptOf) => {
    const dir = await deployableProject(PROJECT);
    const { deploymentId } = buildIn(dir);
    account().fake.fail({ method: 'PUT', path: `/workers/scripts/${scriptOf(deploymentId)}` }, 400);

    await expect(deploy(account(), dir)).rejects.toThrow(/injected/u);
    await expect(deploy(account(), dir)).resolves.toBe(0);

    const { fake } = account();

    expect({
      scripts: sorted(fake.scripts.keys()),
      namespaces: sorted([...fake.kv.values()].map((namespace) => namespace.title)),
      served: servedBy(account(), NAMES.edge),
      live: scriptOn(account(), NAMES.edge).deployments[0]?.versions.length,
      pending: (await ownerMarkOf(account()))?.pending,
    }).toStrictEqual({
      scripts: sorted([...OWN_WORKERS, functionScriptName(PROJECT, deploymentId, 'app')]),
      namespaces: sorted([NAMES.cacheStateTitle, NAMES.edgeStateTitle]),
      served: deploymentId,
      live: 1,
      pending: [],
    });
  });

  it('switches on a second run that stopped before its switch', async () => {
    const dir = await deployableProject(PROJECT);
    buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(0);

    const { deploymentId } = buildIn(dir);
    account().fake.fail(
      { method: 'POST', path: `/workers/scripts/${NAMES.edge}/deployments` },
      400,
    );

    await expect(deploy(account(), dir)).rejects.toThrow(/injected/u);
    expect(servedBy(account(), NAMES.edge)).not.toBe(deploymentId);
    await expect(deploy(account(), dir)).resolves.toBe(0);
    expect(servedBy(account(), NAMES.edge)).toBe(deploymentId);
  });

  it('cleans up, run again for the live deployment, where the run that made it live could not', async () => {
    const first = await deployableProject(PROJECT);
    const older = buildIn(first).deploymentId;

    await expect(deploy(account(), first)).resolves.toBe(0);

    const dir = await deployableProject(PROJECT);
    buildIn(dir);
    const keepNone = (): Promise<number> =>
      runDeploy(deployOptions(dir, { keep: 0 }), account().credentials, account().io);
    const olderApp = functionScriptName(PROJECT, older, 'app');
    // Refused once, and not asked again: the run warns and ends live, the older one still there.
    account().fake.fail({ method: 'DELETE', path: `/workers/scripts/${olderApp}` }, 400);

    await expect(keepNone()).resolves.toBe(0);
    expect(account().fake.scripts.has(olderApp)).toBe(true);

    // The same deployment again: nothing staged or switched, and the cleanup done.
    await expect(keepNone()).resolves.toBe(0);
    expect(account().fake.scripts.has(olderApp)).toBe(false);
  });

  /**
   * Two deployments made live in turn, the first kept; then the second run again, keeping none, as
   * a run of the live deployment that has to confirm it first.
   */
  async function rerunKeepingNone(): Promise<{
    readonly olderApp: string;
    rerun: () => Promise<number>;
  }> {
    const first = await deployableProject(PROJECT);
    const older = buildIn(first).deploymentId;

    await expect(deploy(account(), first)).resolves.toBe(0);

    const dir = await deployableProject(PROJECT);
    buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(0);

    return {
      olderApp: functionScriptName(PROJECT, older, 'app'),
      rerun: () => runDeploy(deployOptions(dir, { keep: 0 }), account().credentials, account().io),
    };
  }

  it('deletes nothing, run again for a live deployment that fails its checks', async () => {
    const { olderApp, rerun } = await rerunKeepingNone();
    const edge = scriptOn(account(), NAMES.edge);
    const before = { versions: edge.versions.length, deployments: edge.deployments.length };
    // The live deployment's pages fail now, as one a run left failing its checks would.
    account().site = () => new Response('broken', { status: 500 });

    await expect(rerun()).resolves.toBe(1);
    expect(errors().some((line) => line.includes('failed its checks'))).toBe(true);
    // The deployment before it is still there to be rolled back to, and the edge as it was.
    expect(account().fake.scripts.has(olderApp)).toBe(true);
    expect({ versions: edge.versions.length, deployments: edge.deployments.length }).toStrictEqual(
      before,
    );
  });

  it('deletes nothing, run again for a live deployment that never answers as itself', async () => {
    const { olderApp, rerun } = await rerunKeepingNone();
    const answer = account().fake.workersDev.get(NAMES.edge);
    // The live version no longer says which deployment it serves.
    account().fake.workersDev.set(NAMES.edge, (request, version, script) => {
      return answer === undefined || new URL(request.url).pathname === READINESS_PATH
        ? new Response(null, { status: 503 })
        : answer(request, version, script);
    });

    await expect(rerun()).resolves.toBe(3);
    expect(account().fake.scripts.has(olderApp)).toBe(true);
  });

  it('does nothing for the deployment that is live already', async () => {
    const dir = await deployableProject(PROJECT);
    const { deploymentId } = buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(0);

    const edge = scriptOn(account(), NAMES.edge);
    const before = { versions: edge.versions.length, deployments: edge.deployments.length };

    await expect(deploy(account(), dir)).resolves.toBe(0);
    expect(servedBy(account(), NAMES.edge)).toBe(deploymentId);
    expect({ versions: edge.versions.length, deployments: edge.deployments.length }).toStrictEqual(
      before,
    );
  });
});

describe('`upwind deploy` over a connection that breaks off', () => {
  const { account, errors, setUp, tearDown } = liveSuite();

  beforeEach(setUp, 60_000);

  afterEach(tearDown);

  it('sends again what was cut off, and leaves the project live and unlocked', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {
      // Read below.
    });
    const dir = await deployableProject(PROJECT);
    const { deploymentId } = buildIn(dir);
    const { blob, kv, seedScope } = AGENT_PATHS;
    const staged = [blob, kv, seedScope, functionScriptName(PROJECT, deploymentId, 'app')];
    const { io, credentials, fake } = account();
    const { send, lost } = breaking(io.fetch, staged);

    await expect(runDeploy(deployOptions(dir), credentials, { ...io, fetch: send })).resolves.toBe(
      0,
    );
    expect(errors()).toStrictEqual([]);
    expect(servedBy(account(), NAMES.edge)).toBe(deploymentId);
    expect(sorted(lost)).toStrictEqual(sorted(staged));
    expect(fake.buckets.has(projectLockBucket(NAMES))).toBe(false);

    const said = new Set(warned.mock.calls.map(([text]) => String(text).split('; ').at(-1)));

    expect([...said]).toStrictEqual(['trying again']);
  });
});

/** What a run asked the account to change since its request `from`, the project lock aside. */
function changesFrom(account: LiveAccount, from: number): string[] {
  return account.fake.requests
    .slice(from)
    .filter((request) => request.method !== 'GET' && !request.path.includes('deploy-lock'))
    .map((request) => `${request.method} ${request.path}`)
    .filter((change) => change !== 'POST /accounts/account-1/r2/buckets');
}

describe("a Worker of a person's own under one of the project's names", () => {
  const { account, errors, setUp, tearDown } = liveSuite();

  beforeEach(setUp, 60_000);

  afterEach(tearDown);

  it.each([NAMES.agent, NAMES.cache, NAMES.cacheRead, NAMES.edge, NAMES.prefetch])(
    'stops a deploy before anything changes, as %s',
    async (name) => {
      const dir = await deployableProject(PROJECT);
      buildIn(dir);

      await expect(deploy(account(), dir)).resolves.toBe(0);

      const theirs = ownWorker(account(), name);
      buildIn(dir);
      const from = account().fake.requests.length;

      await expect(deploy(account(), dir)).resolves.toBe(1);
      expect(errors().join('\n')).toContain(
        `the Worker ${name} is already on the account, and was not made by upwind deploy for shop`,
      );
      expect(changesFrom(account(), from)).toStrictEqual([]);
      expect(account().fake.scripts.get(name)).toBe(theirs);
      expect(theirs.versions).toHaveLength(1);
    },
  );

  it('is not one a run made and stopped before uploading to', async () => {
    const dir = await deployableProject(PROJECT);
    buildIn(dir);
    // The first upload of all, refused rather than broken, which a deploy does not ask again.
    account().fake.fail({ method: 'PUT', path: `/workers/scripts/${NAMES.cache}` }, 400);

    await expect(deploy(account(), dir)).rejects.toThrow('injected');
    expect(scriptOn(account(), NAMES.cache).versions).toStrictEqual([]);

    await expect(deploy(account(), dir)).resolves.toBe(0);
    expect(scriptOn(account(), NAMES.cache).versions).toHaveLength(1);
  });

  it('is not an agent an earlier release uploaded, which had no tag', async () => {
    const dir = await deployableProject(PROJECT);
    buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(0);

    const agent = scriptOn(account(), NAMES.agent);
    for (const [index, version] of agent.versions.entries()) {
      agent.versions[index] = {
        ...version,
        annotations: { 'workers/message': 'upwind deploy (deploy)' },
      };
    }
    const { deploymentId } = buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(0);
    expect(servedBy(account(), NAMES.edge)).toBe(deploymentId);
  });
});

describe('two packages whose names come to one project name', () => {
  const { account, errors, setUp, tearDown } = liveSuite();
  const OURS = '@acme/shop';
  const THEIRS = '@other/shop';

  beforeEach(setUp, 60_000);

  afterEach(tearDown);

  /** The project deployed by a package; the deployment it made live, and the package's project. */
  async function deployedBy(
    packageName: string,
    settings?: unknown,
  ): Promise<{ readonly dir: string; readonly deploymentId: string }> {
    const dir = await deployableProject(PROJECT, settings, packageName);
    const { deploymentId } = buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(0);

    return { dir, deploymentId };
  }

  it('records the package that made the project, its scope with it', async () => {
    await deployedBy(OURS);

    await expect(ownerMarkOf(account())).resolves.toMatchObject({
      project: PROJECT,
      package: OURS,
    });
  });

  it('refuses the second before anything changes, and says what is live and what to do', async () => {
    const { deploymentId } = await deployedBy(OURS);
    const version = liveVersion(account());
    const printed: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((text: string) => {
      printed.push(text);
    });
    const dir = await deployableProject(PROJECT, undefined, THEIRS);
    buildIn(dir);
    const from = account().fake.requests.length;

    await expect(deploy(account(), dir)).resolves.toBe(1);
    expect(changesFrom(account(), from)).toStrictEqual([]);
    expect(servedBy(account(), NAMES.edge)).toBe(deploymentId);
    expect(errors().join('\n')).toContain(
      `was last deployed by the package ${OURS}, and this is the package ${THEIRS}`,
    );
    expect(printed).toContain(`  live: ${deploymentId} (version ${String(version)} at 100%)`);
    await expect(ownerMarkOf(account())).resolves.toMatchObject({ package: OURS });
  });

  it('refuses the second in a dry run too', async () => {
    await deployedBy(OURS);
    const dir = await deployableProject(PROJECT, undefined, THEIRS);
    buildIn(dir);

    await expect(
      runDeploy(deployOptions(dir, { dryRun: true }), account().credentials, account().io),
    ).resolves.toBe(1);
    expect(errors().join('\n')).toContain(`the package ${OURS}`);
  });

  it('goes on where deploy.name says it is the project, and is the one recorded from then on', async () => {
    const first = await deployedBy(OURS);
    const printed: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((text: string) => {
      printed.push(text);
    });
    const second = await deployedBy(THEIRS, { name: PROJECT });

    expect(printed).toContain(
      `  shop was last deployed by the package ${OURS}, and this is the package ${THEIRS}: deploy.name says it is the same project`,
    );
    expect(servedBy(account(), NAMES.edge)).toBe(second.deploymentId);
    await expect(ownerMarkOf(account())).resolves.toMatchObject({ package: THEIRS });

    // The package it was is the other one now, and is refused in its turn.
    buildIn(first.dir);

    await expect(deploy(account(), first.dir)).resolves.toBe(1);
    expect(servedBy(account(), NAMES.edge)).toBe(second.deploymentId);
  });

  it('leaves the project the package it was where the new one was never made live', async () => {
    const first = await deployedBy(OURS);
    const before = liveVersion(account());
    account().site = (_, version) =>
      version.id === before ? undefined : new Response('broken', { status: 500 });
    const dir = await deployableProject(PROJECT, { name: PROJECT }, THEIRS);
    buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(1);
    expect(servedBy(account(), NAMES.edge)).toBe(first.deploymentId);
    await expect(ownerMarkOf(account())).resolves.toMatchObject({ package: OURS });

    account().site = undefined;
    buildIn(first.dir);

    await expect(deploy(account(), first.dir)).resolves.toBe(0);
  });

  it('accepts a mark upwind 0.8.0 wrote, which names no package, and writes the package in it', async () => {
    const { dir } = await deployedBy(OURS);
    const mark = await ownerMarkOf(account());
    const older = { v: 1, project: mark?.project, made: mark?.made, pending: mark?.pending };
    await writeOwnerMarkOf(account(), older);
    buildIn(dir);

    await expect(deploy(account(), dir)).resolves.toBe(0);
    await expect(ownerMarkOf(account())).resolves.toStrictEqual({ ...older, package: OURS });

    // By a run of the live deployment as well, which deploys nothing.
    await writeOwnerMarkOf(account(), older);

    await expect(deploy(account(), dir)).resolves.toBe(0);
    await expect(ownerMarkOf(account())).resolves.toStrictEqual({ ...older, package: OURS });
  });

  it('keeps the deployment live where the package cannot be written, and says so', async () => {
    const { dir } = await deployedBy(OURS);
    const mark = await ownerMarkOf(account());
    const older = { v: 1, project: mark?.project, made: mark?.made, pending: mark?.pending };
    await writeOwnerMarkOf(account(), older);
    const warnings: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((text: string) => {
      warnings.push(text);
    });
    const { deploymentId } = buildIn(dir);
    account().fake.fail({ method: 'PUT', path: /\/objects\/upwind(?:%2F|\/)owner\.json$/u }, 400);

    await expect(deploy(account(), dir)).resolves.toBe(0);
    expect(servedBy(account(), NAMES.edge)).toBe(deploymentId);
    expect(warnings).toContainEqual(
      expect.stringContaining(
        `the deployment is live, and ${NAMES.artifactsBucket} does not say which package deployed it`,
      ),
    );
  });
});

describe('what a deploy says it came to', () => {
  const { account, setUp, tearDown } = liveSuite();
  let printed: string[];

  beforeEach(async () => {
    await setUp();
    printed = [];
    vi.spyOn(console, 'log').mockImplementation((text: string) => {
      printed.push(text);
    });
  }, 60_000);

  afterEach(tearDown);

  it('tells a new deployment made live from a run of the one live already', async () => {
    const dir = await deployableProject(PROJECT, {
      checks: ['/', { path: '/robots.txt', expect: [200] }],
    });
    const { deploymentId } = buildIn(dir);
    const outcomes: DeployOutcome[] = [];
    const observe = (outcome: DeployOutcome): void => {
      outcomes.push(outcome);
    };

    await expect(
      runDeploy(deployOptions(dir), account().credentials, { ...account().io, observe }),
    ).resolves.toBe(0);

    const first = printed.findIndex((text) => text.includes(`${deploymentId} is live at`));

    // Where it is, how long it took and its checks, before what the cleanup did.
    expect(printed.slice(first + 1, first + 3)).toStrictEqual([
      expect.stringMatching(/^ {2}took \d+ s$/u),
      '  checks: / 200, expected below 500 — passed; /robots.txt 200, expected 200 — passed',
    ]);
    expect(printed.findIndex((text) => text.startsWith('upwind: kept'))).toBeGreaterThan(first);

    await expect(
      runDeploy(deployOptions(dir), account().credentials, { ...account().io, observe }),
    ).resolves.toBe(0);

    expect(outcomes.map((outcome) => outcome.kind)).toStrictEqual(['live', 'already-live']);
    expect(outcomes[0]?.kind === 'live' && outcomes[0].url.startsWith('https://shop-edge.')).toBe(
      true,
    );
    expect(outcomes[0]).toMatchObject({
      deploymentId,
      checks: [
        { path: '/', ok: true },
        { path: '/robots.txt', expect: [200], status: 200, ok: true },
      ],
    });
    expect(printed.some((text) => text.endsWith(': no new deployment was made'))).toBe(true);
  });

  /** What a deploy prints with `--json`, on its way to the account it is given. */
  async function jsonOf(dir: string): Promise<unknown> {
    const written: string[] = [];
    const write = (chunk: unknown, ...rest: unknown[]): boolean => {
      written.push(String(chunk));
      for (const argument of rest) {
        if (typeof argument === 'function') {
          (argument as () => void)();
        }
      }
      return true;
    };
    vi.spyOn(process.stdout, 'write').mockImplementation(write);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    startJsonOutput('deploy');
    try {
      await expect(
        runDeploy(deployOptions(dir), account().credentials, account().io),
      ).resolves.toBe(0);

      await finishJson(0);
    } finally {
      resetJsonOutput();
    }
    return JSON.parse(written.join('')) as unknown;
  }

  it('ends a --json result with the stage the deploy came to, not the one it started', async () => {
    const dir = await deployableProject(PROJECT, { checks: ['/'] });
    buildIn(dir);

    await expect(jsonOf(dir)).resolves.toMatchObject({
      ok: true,
      stage: 'deployed',
      outcome: { kind: 'live' },
    });
  });

  it('says in a --json plan what is live now, and which package deployed it last', async () => {
    const dir = await deployableProject(PROJECT, undefined, '@acme/shop');
    const { deploymentId } = buildIn(dir);

    await expect(jsonOf(dir)).resolves.toMatchObject({
      plan: { package: '@acme/shop', live: [], lastDeployedBy: null },
    });

    const versionId = liveVersion(account());
    buildIn(dir);

    await expect(jsonOf(dir)).resolves.toMatchObject({
      plan: {
        live: [{ deploymentId, versionId, percentage: 100 }],
        lastDeployedBy: '@acme/shop',
      },
    });
  });
});

describe('a route gate the command cannot bind', () => {
  it.each(['/', '/robots.txt'])(
    'refuses before reaching an account when checks name %s',
    async (check) => {
      const dir = projectDir();
      writeBundle(dir, bundleOf(deployableFunction(dir), { gates: { '/': 'members' } }));
      const settings: DeploySettings = {
        file: undefined,
        project: PROJECT,
        named: false,
        packageName: 'shop',
        workersDev: true,
        hostnames: [],
        keep: 5,
        storage: [],
        secrets: [],
        images: false,
        checks: [check],
        cspNonce: undefined,
        logs: false,
        bindings: [],
      };
      const secrets: ReadonlyMap<string, string> = new Map();
      const plan = await preflight({ projectDir: dir, settings, secrets });
      const remote = fakeCloudflare();
      // A missing refusal stops at the first lock request rather than uploading any Worker.
      remote.fail({ method: 'POST', path: '/r2/buckets' }, 400);

      const deployed = deployToAccount({
        scope: {
          client: createCloudflareClient({ apiToken: 'token', fetch: remote.fetch }),
          accountId: 'account-1',
        },
        settings,
        plan,
        secrets,
        message: undefined,
        resetCacheKey: false,
        fetch: remote.fetch,
      });

      await expect(deployed).rejects.toThrow('route gates');
      await expect(deployed).rejects.toThrow('`upwind deploy` does not bind yet');

      expect({
        remoteCalls: remote.requests.length + remote.workersDevRequests.length,
        workers: remote.scripts.size,
        buckets: remote.buckets.size,
      }).toStrictEqual({ remoteCalls: 0, workers: 0, buckets: 0 });
    },
  );
});
