import { DURABLE_OBJECT_EXPORT } from '@stayingupwind/core/bundle';
import { RESOURCES_MANIFEST_BINDING } from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runDeploy } from '../../src/deploy/command.ts';
import { runDestroy } from '../../src/deploy/destroy.ts';
import { functionScriptName, objectOwnerName, projectNames } from '../../src/deploy/names.ts';
import { projectLockBucket } from '../../src/deploy/project-lock.ts';
import { runRollback } from '../../src/deploy/rollback.ts';
import { OWNER_KEY } from '../../src/deploy/workers/protocol.ts';
import { bindingText, type FakeVersion } from './fake-cloudflare.ts';
import {
  buildIn,
  deployableProject,
  deployOptions,
  type LiveAccount,
  liveAccount,
  objectSource,
  ownerMarkOf,
  scriptOn,
  servedBy,
} from './live-account.ts';

/**
 * The application's own Durable Object classes from end to end, on an account that answers as
 * Cloudflare's does (`live-account.ts`): kept in a Worker each, given a build's code by a deploy and
 * put back where the edge does not switch to it, gone back with by a rollback, and left with their
 * data by a destroy that was not told to take it.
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
const COUNTERS = objectOwnerName(PROJECT, 'COUNTERS');
const ROOMS = objectOwnerName(PROJECT, 'ROOMS');

interface Binding {
  readonly type: string;
  readonly name: string;
  readonly [key: string]: unknown;
}

const held: { account?: LiveAccount; printed: string[]; warnings: string[]; errors: string[] } = {
  printed: [],
  warnings: [],
  errors: [],
};

function account(): LiveAccount {
  if (held.account === undefined) {
    throw new Error('no account yet');
  }
  return held.account;
}

async function setUp(): Promise<void> {
  held.account = await liveAccount(PROJECT);
  // As Cloudflare refuses a binding to a class that is not there yet.
  held.account.fake.checkBindings = true;
  held.printed = [];
  held.warnings = [];
  held.errors = [];
  vi.spyOn(console, 'log').mockImplementation((text: string) => {
    held.printed.push(text);
  });
  vi.spyOn(console, 'warn').mockImplementation((text: string) => {
    held.warnings.push(text);
  });
  vi.spyOn(console, 'error').mockImplementation((text: string) => {
    held.errors.push(text);
  });
}

async function tearDown(): Promise<void> {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await held.account?.dispose();
}

function deploy(dir: string): Promise<number> {
  return runDeploy(deployOptions(dir), account().credentials, account().io);
}

function rollback(dir: string, to?: string): Promise<number> {
  return runRollback({ projectDir: dir, to }, account().credentials, account().io);
}

function destroy(dir: string, includeStorage: boolean): Promise<number> {
  return runDestroy(
    { projectDir: dir, yes: true, includeStorage },
    account().credentials,
    account().io,
  );
}

/** A build of the project with these classes, deployed; the deployment's id. */
async function deployed(dir: string, classes: Readonly<Record<string, string>>): Promise<string> {
  const { deploymentId } = buildIn(dir, {}, classes);

  await expect(deploy(dir)).resolves.toBe(0);

  return deploymentId;
}

/** The version of a Worker that has all of its traffic. */
function running(worker: string): FakeVersion {
  const script = scriptOn(account(), worker);
  const [share] = script.deployments[0]?.versions ?? [];
  const version = script.versions.find((candidate) => candidate.id === share?.version_id);
  if (version === undefined || share?.percentage !== 100) {
    throw new Error(`${worker} runs no one version`);
  }
  return version;
}

function bindingsIn(version: FakeVersion): readonly Binding[] {
  return version.metadata['bindings'] as readonly Binding[];
}

function named(version: FakeVersion, name: string): Binding | undefined {
  return bindingsIn(version).find((binding) => binding.name === name);
}

/** The site answering every version of the edge but the ones it has now with a failure. */
function failNewVersions(): void {
  const known = new Set(scriptOn(account(), NAMES.edge).versions.map((version) => version.id));
  account().site = (_, version) =>
    known.has(version.id) ? undefined : new Response('broken', { status: 500 });
}

describe("a Durable Object class of the application's own", () => {
  beforeEach(setUp, 60_000);

  afterEach(tearDown);

  it('is kept in a Worker of its own, which nothing reaches but by a binding', async () => {
    const dir = await deployableProject(PROJECT);
    await deployed(dir, { COUNTERS: objectSource('one') });
    const owner = scriptOn(account(), COUNTERS);

    expect(held.errors).toStrictEqual([]);

    // Declared, so that Cloudflare makes the namespace once and no upload has to know whether it did.
    expect(running(COUNTERS).metadata['exports']).toStrictEqual({
      [DURABLE_OBJECT_EXPORT]: { type: 'durable-object', storage: 'sqlite' },
    });
    expect(running(COUNTERS).metadata['migrations']).toBeUndefined();
    expect([...(owner.namespaces?.keys() ?? [])]).toStrictEqual([DURABLE_OBJECT_EXPORT]);
    expect(owner.subdomain).toStrictEqual({ enabled: false, previews_enabled: false });
    expect((await ownerMarkOf(account()))?.made['do:COUNTERS']).toBe(COUNTERS);
  });

  it('is bound to the Functions under its name, and listed for the SDK to find', async () => {
    const dir = await deployableProject(PROJECT);
    const deploymentId = await deployed(dir, { COUNTERS: objectSource('one') });
    const app = running(functionScriptName(PROJECT, deploymentId, 'app'));

    expect(servedBy(account(), NAMES.edge)).toBe(deploymentId);
    expect(named(app, 'COUNTERS')).toStrictEqual({
      type: 'durable_object_namespace',
      name: 'COUNTERS',
      class_name: DURABLE_OBJECT_EXPORT,
      script_name: COUNTERS,
    });
    // What the SDK's `durableObject('COUNTERS')` finds it by.
    expect(JSON.parse(bindingText(app, RESOURCES_MANIFEST_BINDING) ?? '')).toStrictEqual([
      { name: 'COUNTERS', type: 'durable_object_namespace' },
    ]);
  });

  it("is given what the application's Functions are, its own namespace and the others' too", async () => {
    vi.stubEnv('AUTH_SECRET', 'a'.repeat(32));
    const dir = await deployableProject(PROJECT, {
      storage: { DB: 'd1' },
      secrets: ['AUTH_SECRET'],
      logs: true,
    });
    await deployed(dir, { COUNTERS: objectSource('counters'), ROOMS: objectSource('rooms') });

    expect(held.errors).toStrictEqual([]);

    const bindings = bindingsIn(running(COUNTERS)).map(({ type, name }) => `${type} ${name}`);

    expect(bindings).toStrictEqual([
      'secret_text AUTH_SECRET',
      'd1 DB',
      'durable_object_namespace COUNTERS',
      'durable_object_namespace ROOMS',
    ]);
    expect(named(running(COUNTERS), 'COUNTERS')).not.toHaveProperty('script_name');
    expect(named(running(COUNTERS), 'ROOMS')).toHaveProperty('script_name', ROOMS);
    expect(named(running(ROOMS), 'COUNTERS')).toHaveProperty('script_name', COUNTERS);
    expect(running(COUNTERS).metadata['observability']).toStrictEqual({ enabled: true });
  });

  it('is left running by a deploy that changes nothing of it', async () => {
    const dir = await deployableProject(PROJECT);
    await deployed(dir, { COUNTERS: objectSource('one') });
    const before = running(COUNTERS);
    await deployed(dir, { COUNTERS: objectSource('one') });

    expect(running(COUNTERS)).toBe(before);
    expect(scriptOn(account(), COUNTERS).versions).toHaveLength(1);
  });

  it('keeps its namespace through a deploy that changes it', async () => {
    const dir = await deployableProject(PROJECT);
    await deployed(dir, { COUNTERS: objectSource('one') });
    const before = running(COUNTERS);
    const namespace = scriptOn(account(), COUNTERS).namespaces?.get(DURABLE_OBJECT_EXPORT);
    await deployed(dir, { COUNTERS: objectSource('two') });

    expect(running(COUNTERS)).not.toBe(before);
    expect(scriptOn(account(), COUNTERS).namespaces?.get(DURABLE_OBJECT_EXPORT)).toBe(namespace);
  });

  it('is uploaded by every deploy that gives it a secret, which may have changed', async () => {
    vi.stubEnv('AUTH_SECRET', 'a'.repeat(32));
    const dir = await deployableProject(PROJECT, { secrets: ['AUTH_SECRET'] });
    await deployed(dir, { COUNTERS: objectSource('one') });
    vi.stubEnv('AUTH_SECRET', 'b'.repeat(32));
    await deployed(dir, { COUNTERS: objectSource('one') });

    expect(bindingText(running(COUNTERS), 'AUTH_SECRET')).toBe('b'.repeat(32));
    // Nothing the account lists says what a secret is.
    expect(JSON.stringify(running(COUNTERS).annotations)).not.toContain('AUTH_SECRET');
  });

  it('keeps its namespace where the answer to the upload that made it was lost', async () => {
    const dir = await deployableProject(PROJECT);
    buildIn(dir, {}, { COUNTERS: objectSource('one') });
    const io = {
      ...account().io,
      fetch: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const request = new Request(input, init);
        const uploads =
          request.method === 'PUT' && request.url.endsWith(`/workers/scripts/${COUNTERS}`);
        const answer = await account().io.fetch(request);
        return uploads ? new Response('bad gateway', { status: 502 }) : answer;
      },
    };

    await expect(runDeploy(deployOptions(dir), account().credentials, io)).rejects.toThrow(/502/u);

    const namespace = scriptOn(account(), COUNTERS).namespaces?.get(DURABLE_OBJECT_EXPORT);

    expect(namespace).toBeDefined();

    // The lock such a run keeps, removed by hand as it asks for once what it sent has settled.
    account().fake.buckets.delete(projectLockBucket(NAMES));
    await deployed(dir, { COUNTERS: objectSource('two') });

    expect(scriptOn(account(), COUNTERS).namespaces?.get(DURABLE_OBJECT_EXPORT)).toBe(namespace);
  });

  it('is left with its data where a build no longer has it, and said to be', async () => {
    const dir = await deployableProject(PROJECT);
    await deployed(dir, { COUNTERS: objectSource('one') });
    held.printed.length = 0;
    await deployed(dir, {});

    expect(account().fake.scripts.has(COUNTERS)).toBe(true);
    expect((await ownerMarkOf(account()))?.made['do:COUNTERS']).toBe(COUNTERS);
    expect(held.printed.join('\n')).toContain(
      `this build does not have, left as they are with their data: COUNTERS in ${COUNTERS}`,
    );
  });

  it('is refused a Worker of its name that no deploy of the project made', async () => {
    const dir = await deployableProject(PROJECT);
    await deployed(dir, {});
    account().fake.scripts.set(COUNTERS, {
      name: COUNTERS,
      versions: [],
      deployments: [],
      subdomain: { enabled: true, previews_enabled: true },
      migrationTag: undefined,
      secrets: new Map(),
    });
    buildIn(dir, {}, { COUNTERS: objectSource('one') });

    await expect(deploy(dir)).rejects.toThrow(
      `${COUNTERS} is on the account, and was not made for shop's COUNTERS`,
    );
    expect(scriptOn(account(), COUNTERS).versions).toStrictEqual([]);
  });

  it('is taken up by the next run where one stopped before it was recorded', async () => {
    const dir = await deployableProject(PROJECT);
    await deployed(dir, { COUNTERS: objectSource('one') });
    const mark = await ownerMarkOf(account());
    const { 'do:COUNTERS': owner, ...made } = mark?.made ?? {};
    const bucket = await account().stack.mf.getR2Bucket('ARTIFACTS', 'agent');
    await bucket.put(
      OWNER_KEY,
      JSON.stringify({ v: 1, project: PROJECT, made, pending: ['do:COUNTERS'] }),
    );

    expect(owner).toBe(COUNTERS);

    await deployed(dir, { COUNTERS: objectSource('two') });

    await expect(ownerMarkOf(account())).resolves.toMatchObject({
      made: { 'do:COUNTERS': COUNTERS },
      pending: [],
    });
  });
});

describe("a class's code, where the edge does not switch to the deployment", () => {
  beforeEach(setUp, 60_000);

  afterEach(tearDown);

  it('is what it ran before, where the deployment fails its checks', async () => {
    const dir = await deployableProject(PROJECT);
    const first = await deployed(dir, { COUNTERS: objectSource('one') });
    const before = running(COUNTERS);
    const during: string[] = [];
    failNewVersions();
    const { site } = account();
    account().site = (request, version) => {
      during.push(running(COUNTERS).id);
      return site?.(request, version);
    };
    buildIn(dir, {}, { COUNTERS: objectSource('two') });

    await expect(deploy(dir)).resolves.toBe(1);
    expect(servedBy(account(), NAMES.edge)).toBe(first);
    // Checked against the class it was built with, which is not the one that is left.
    expect(during).not.toContain(before.id);
    expect(running(COUNTERS)).toBe(before);
    expect(held.printed.join('\n')).toContain('put COUNTERS back to the code it ran before');
  });

  it('is what it ran before, where the run stops with a failure', async () => {
    const dir = await deployableProject(PROJECT);
    await deployed(dir, { COUNTERS: objectSource('one') });
    const before = running(COUNTERS);
    const { deploymentId } = buildIn(dir, {}, { COUNTERS: objectSource('two') });
    const app = functionScriptName(PROJECT, deploymentId, 'app');
    account().fake.fail({ method: 'PUT', path: `/workers/scripts/${app}` }, 400);

    await expect(deploy(dir)).rejects.toThrow(/with 400/u);
    expect(running(COUNTERS)).toBe(before);
  });

  it('is what it ran before, where the class after it is refused', async () => {
    const dir = await deployableProject(PROJECT);
    await deployed(dir, { COUNTERS: objectSource('one'), ROOMS: objectSource('one') });
    const before = [running(COUNTERS), running(ROOMS)];
    buildIn(dir, {}, { COUNTERS: objectSource('two'), ROOMS: objectSource('two') });
    account().fake.fail({ method: 'PUT', path: `/workers/scripts/${ROOMS}` }, 400);

    await expect(deploy(dir)).rejects.toThrow(/with 400/u);
    expect(scriptOn(account(), COUNTERS).versions.length).toBeGreaterThan(before.length);
    expect([running(COUNTERS), running(ROOMS)]).toStrictEqual(before);
  });

  it('may be the new one, and is said where to put it back, where it cannot be put back', async () => {
    const dir = await deployableProject(PROJECT);
    await deployed(dir, { COUNTERS: objectSource('one') });
    const before = running(COUNTERS);
    failNewVersions();
    buildIn(dir, {}, { COUNTERS: objectSource('two') });
    account().fake.fail({ method: 'POST', path: `/workers/scripts/${COUNTERS}/deployments` }, 400);

    await expect(deploy(dir)).resolves.toBe(1);
    expect(held.warnings.join('\n')).toContain(
      `COUNTERS may still run the code this run gave it, which the live deployment was not deployed with`,
    );
    expect(held.warnings.join('\n')).toContain(`give version ${before.id} of ${COUNTERS}`);
  });
});

describe('a rollback of a deployment with Durable Object classes', () => {
  beforeEach(setUp, 60_000);

  afterEach(tearDown);

  it('goes back with the class the deployment was deployed with, and forward again', async () => {
    const dir = await deployableProject(PROJECT);
    const first = await deployed(dir, { COUNTERS: objectSource('one') });
    const one = running(COUNTERS);
    const second = await deployed(dir, { COUNTERS: objectSource('two') });
    const two = running(COUNTERS);

    await expect(rollback(dir)).resolves.toBe(0);
    expect(servedBy(account(), NAMES.edge)).toBe(first);
    expect(running(COUNTERS)).toBe(one);
    // Given its traffic back, not uploaded again: the values it was uploaded with are its own.
    expect(scriptOn(account(), COUNTERS).versions).toHaveLength(2);

    await expect(rollback(dir, second)).resolves.toBe(0);
    expect(running(COUNTERS)).toBe(two);
  });

  it('leaves the class where the deployment ran the same code', async () => {
    const dir = await deployableProject(PROJECT);
    await deployed(dir, { COUNTERS: objectSource('one') });
    await deployed(dir, { COUNTERS: objectSource('one') });
    const deployments = scriptOn(account(), COUNTERS).deployments.length;

    await expect(rollback(dir)).resolves.toBe(0);
    expect(scriptOn(account(), COUNTERS).deployments).toHaveLength(deployments);
  });

  it('puts the class back where the deployment gone back to fails its checks', async () => {
    const dir = await deployableProject(PROJECT);
    await deployed(dir, { COUNTERS: objectSource('one') });
    const second = await deployed(dir, { COUNTERS: objectSource('two') });
    const two = running(COUNTERS);
    failNewVersions();

    await expect(rollback(dir)).resolves.toBe(1);
    expect(servedBy(account(), NAMES.edge)).toBe(second);
    expect(running(COUNTERS)).toBe(two);
  });

  it('refuses a deployment whose class is no longer to be had', async () => {
    const dir = await deployableProject(PROJECT);
    const first = await deployed(dir, { COUNTERS: objectSource('one') });
    const one = running(COUNTERS);
    const second = await deployed(dir, { COUNTERS: objectSource('two') });
    const { versions } = scriptOn(account(), COUNTERS);
    versions.splice(versions.indexOf(one), 1);

    await expect(rollback(dir, first)).resolves.toBe(1);
    expect(servedBy(account(), NAMES.edge)).toBe(second);
    expect(held.errors.join('\n')).toContain(
      `the code of its Durable Object class COUNTERS is no longer among the versions of ${COUNTERS}`,
    );
  });
});

describe('`upwind destroy` of a project with Durable Object classes', () => {
  beforeEach(setUp, 60_000);

  afterEach(tearDown);

  it('leaves them with their data, and the record a deploy takes them up again by', async () => {
    const dir = await deployableProject(PROJECT);
    await deployed(dir, { COUNTERS: objectSource('one') });
    const namespace = scriptOn(account(), COUNTERS).namespaces?.get(DURABLE_OBJECT_EXPORT);

    await expect(destroy(dir, false)).resolves.toBe(0);
    expect([...account().fake.scripts.keys()]).toStrictEqual([COUNTERS]);
    expect(held.printed.join('\n')).toContain(`do:COUNTERS (${COUNTERS})`);

    await deployed(dir, { COUNTERS: objectSource('two') });

    expect(scriptOn(account(), COUNTERS).namespaces?.get(DURABLE_OBJECT_EXPORT)).toBe(namespace);
  });

  it('deletes them with --include-storage, one no build has any more among them', async () => {
    const dir = await deployableProject(PROJECT, { storage: { DB: 'd1' } });
    await deployed(dir, { COUNTERS: objectSource('one'), ROOMS: objectSource('rooms') });
    await deployed(dir, { ROOMS: objectSource('rooms') });
    const from = account().fake.requests.length;

    await expect(destroy(dir, true)).resolves.toBe(0);
    expect(account().fake.scripts.size).toBe(0);
    expect(account().fake.buckets.size).toBe(0);

    const deletions = account()
      .fake.requests.slice(from)
      .filter((request) => request.method === 'DELETE')
      .map((request) => request.path);
    const database = deletions.findIndex((path) => path.includes('/d1/database/'));

    // Each is bound to the database, which goes only once neither is there to read it.
    expect(database).toBeGreaterThan(
      Math.max(
        ...[COUNTERS, ROOMS].map((name) => deletions.findIndex((path) => path.endsWith(name))),
      ),
    );
    expect(deletions.filter((path) => path.includes('-do-'))).toHaveLength(2);
  });
});
