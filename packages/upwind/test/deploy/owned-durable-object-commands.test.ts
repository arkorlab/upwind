/* eslint-disable unicorn/no-keyword-prefix -- `className` is the field a Durable Object's declaration names its class by. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readAccount } from '../../src/deploy/account.ts';
import { createCloudflareClient } from '../../src/deploy/cloudflare/client.ts';
import { workerForm } from '../../src/deploy/cloudflare/form.ts';
import { putScript } from '../../src/deploy/cloudflare/workers.ts';
import { runDeploy } from '../../src/deploy/command.ts';
import { runDestroy } from '../../src/deploy/destroy.ts';
import { deploymentOfScript, projectNames } from '../../src/deploy/names.ts';
import { planOwnedDurableObjects } from '../../src/deploy/owned-durable-object-plan.ts';
import { projectLockBucket, withProjectLock } from '../../src/deploy/project-lock.ts';
import { runRollback } from '../../src/deploy/rollback.ts';
import { OWNER_KEY } from '../../src/deploy/workers/protocol.ts';
import {
  bucketKeys,
  buildIn,
  deployableProject,
  deployOptions,
  type LiveAccount,
  liveAccount,
  ownerMarkOf,
  servedBy,
  sorted,
} from './live-account.ts';

/**
 * What the commands as they are today — `upwind deploy`, `rollback` and `destroy`, none of which
 * makes a Durable Object owner yet — do to an owner Worker that is on the account, and to an owner
 * mark that records one. The owner is put there by the test, under the name the dry run proposes.
 *
 * Two things here are what executing #741 builds on, and must stay true: no command deletes or
 * writes to a Worker of an owner's name, and nothing is written twice under the project's lock.
 * One is what it has to change, and says so: a destroy that leaves the owner deletes the mark.
 */

// Bundled once for the file, as in the deploy's own suite.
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
const BINDING = 'COUNTERS';

/** The owner Worker the dry run proposes for the binding, in a project. */
function ownerOf(project: string): string {
  const plan = planOwnedDurableObjects({
    project,
    declarations: [{ name: BINDING, module: 'src/counter.ts', className: 'Counter' }],
    exportsByBinding: new Map([[BINDING, new Set(['UpwindDurableObject'])]]),
    reservedBindings: new Set(),
  });
  const [object] = plan.status === 'preview' ? plan.objects : [];
  if (object === undefined) {
    throw new Error(`no owner is planned for ${BINDING}`);
  }
  return object.ownerWorker;
}

const OWNER = ownerOf(PROJECT);

/** An upload of a Worker with nothing in it. */
function emptyForm(): FormData {
  return workerForm({ main_module: 'index.mjs', compatibility_date: '2026-09-15', bindings: [] }, [
    { name: 'index.mjs', type: 'esm', bytes: new TextEncoder().encode('export default {};') },
  ]);
}

/** What a write was refused with; nothing where it was taken. */
async function refusalOf(writing: Promise<void>): Promise<string | undefined> {
  try {
    await writing;
    return undefined;
  } catch (error) {
    return String(error);
  }
}

/** What the account holds of the project. */
async function holdings(account: LiveAccount): Promise<unknown> {
  return {
    scripts: sorted(account.fake.scripts.keys()),
    buckets: sorted(account.fake.buckets.keys()),
    objects: await bucketKeys(account),
    mark: await ownerMarkOf(account),
  };
}

describe("an owner Worker's name", () => {
  it.each(['shop', 'a1', 'shop-do', 'a-project-of-24-letters1'])(
    'is no Function of %s, none of its own Workers, and a name a Worker may have',
    (project) => {
      const owner = ownerOf(project);

      expect(owner).toMatch(/^[a-z][a-z\d-]*-do-[\da-f]{24}$/u);
      expect(owner.length).toBeLessThanOrEqual(63);
      expect(deploymentOfScript(project, owner)).toBeUndefined();
      expect(Object.values(projectNames(project))).not.toContain(owner);
    },
  );

  it('is another project’s under no project name, a longer one that begins the same included', () => {
    const owners = ['shop', 'shop-do', 'shop-do-do'].map((project) => ownerOf(project));

    expect(new Set(owners).size).toBe(3);
    expect(deploymentOfScript('shop', ownerOf('shop-do'))).toBeUndefined();
  });
});

describe('the commands as they are, and an owner Worker on the account', () => {
  let account: LiveAccount;
  let errors: string[];
  let warnings: string[];

  beforeEach(async () => {
    account = await liveAccount(PROJECT);
    errors = [];
    warnings = [];
    vi.spyOn(console, 'log').mockImplementation(() => {
      // What a run says of its progress is no part of these tests.
    });
    vi.spyOn(console, 'error').mockImplementation((text: string) => {
      errors.push(text);
    });
    vi.spyOn(console, 'warn').mockImplementation((text: string) => {
      warnings.push(text);
    });
  }, 60_000);

  afterEach(async () => {
    vi.restoreAllMocks();
    await account.dispose();
  });

  /** A project with a deployment live on the account; its directory. */
  async function deployed(deploy?: unknown): Promise<string> {
    const dir = await deployableProject(PROJECT, deploy);
    buildIn(dir);

    await expect(runDeploy(deployOptions(dir), account.credentials, account.io)).resolves.toBe(0);

    return dir;
  }

  /** An owner Worker on the account, older than any cleanup waits for. */
  function plantOwner(): void {
    account.fake.scripts.set(OWNER, {
      name: OWNER,
      versions: [],
      deployments: [],
      subdomain: { enabled: false, previews_enabled: false },
      migrationTag: 'upwind-do-v1',
      secrets: new Map(),
      createdOn: '2020-01-01T00:00:00.000Z',
    });
  }

  /** Every request since `from` that would change the owner Worker. */
  function ownerWritesSince(from: number): unknown[] {
    return account.fake.requests
      .slice(from)
      .filter((request) => request.method !== 'GET' && request.path.includes(OWNER));
  }

  /** The owner mark rewritten as the test says, as another version of the CLI would leave it. */
  async function rewriteMark(edit: (mark: Record<string, unknown>) => void): Promise<void> {
    const mark: Record<string, unknown> = { ...(await ownerMarkOf(account)) };
    edit(mark);
    const bucket = await account.stack.mf.getR2Bucket('ARTIFACTS', 'agent');
    await bucket.put(OWNER_KEY, JSON.stringify(mark));
  }

  const destroy = (dir: string, includeStorage = false): Promise<number> =>
    runDestroy({ projectDir: dir, yes: true, includeStorage }, account.credentials, account.io);

  it('a deploy and its cleanup of older deployments write nothing to the owner', async () => {
    const dir = await deployed({ keep: 0 });
    plantOwner();
    const from = account.fake.requests.length;

    buildIn(dir);

    await expect(runDeploy(deployOptions(dir), account.credentials, account.io)).resolves.toBe(0);

    buildIn(dir);

    await expect(runDeploy(deployOptions(dir), account.credentials, account.io)).resolves.toBe(0);
    expect(ownerWritesSince(from)).toStrictEqual([]);
    expect(account.fake.scripts.has(OWNER)).toBe(true);
  });

  it('a rollback writes nothing to the owner', async () => {
    const dir = await deployableProject(PROJECT);
    const first = buildIn(dir);

    await expect(runDeploy(deployOptions(dir), account.credentials, account.io)).resolves.toBe(0);

    buildIn(dir);

    await expect(runDeploy(deployOptions(dir), account.credentials, account.io)).resolves.toBe(0);

    plantOwner();
    const from = account.fake.requests.length;

    await expect(
      runRollback({ projectDir: dir, to: undefined }, account.credentials, account.io),
    ).resolves.toBe(0);
    expect(servedBy(account, NAMES.edge)).toBe(first.deploymentId);
    expect(ownerWritesSince(from)).toStrictEqual([]);
    expect(account.fake.scripts.has(OWNER)).toBe(true);
  });

  it.each([false, true])(
    'a destroy leaves the owner, with --include-storage %s',
    async (includeStorage) => {
      const dir = await deployed({ storage: { UPWIND_KV: 'kv' } });
      plantOwner();
      const from = account.fake.requests.length;

      await expect(destroy(dir, includeStorage)).resolves.toBe(0);
      expect(ownerWritesSince(from)).toStrictEqual([]);
      expect(sorted(account.fake.scripts.keys())).toStrictEqual([OWNER]);
    },
  );

  // What executing #741 has to change: the owner is left, and so is nothing that says whose it is.
  // The next deploy of the project then meets a Worker of an owner's name it has no record of.
  it('a destroy that leaves an owner deletes the mark and the bucket all the same', async () => {
    const dir = await deployed();
    plantOwner();

    await expect(destroy(dir)).resolves.toBe(0);

    const client = createCloudflareClient({ apiToken: 'token', fetch: account.fake.fetch });
    const view = await readAccount({ client, accountId: 'account-1' }, NAMES);

    expect(sorted(account.fake.scripts.keys())).toStrictEqual([OWNER]);
    expect(sorted(account.fake.buckets.keys())).toStrictEqual([]);
    // Nor does the account's view count an owner among the project's Workers, or find fault.
    expect(view.projectWorkers).toStrictEqual([]);
    expect(view.problems).toStrictEqual([]);
  });

  it('an upload under the project lock whose answer is lost is sent once, and nothing after it', async () => {
    const sent: string[] = [];
    const send: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      const response = await account.fake.fetch(request.clone());
      const upload = request.method === 'PUT' && request.url.endsWith(`/workers/scripts/${OWNER}`);
      if (upload) {
        sent.push(request.method);
        throw new TypeError('the answer was lost');
      }
      return response;
    };
    const client = createCloudflareClient({
      apiToken: 'token',
      fetch: send,
      sleep: () => Promise.resolve(),
    });
    const later: unknown[] = [];

    await expect(
      withProjectLock({ client, accountId: 'account-1' }, NAMES, async (held) => {
        try {
          await putScript(held.scope, OWNER, emptyForm());
        } catch (error) {
          // What a caller that swallowed the failure would try next.
          const again = putScript(held.scope, OWNER, emptyForm());
          later.push(await refusalOf(again));
          throw error;
        }
      }),
    ).rejects.toThrow('the answer was lost');
    // `putScript` asks to be repeated, and outside the lock is: five times. Not under it.
    expect(sent).toStrictEqual(['PUT']);
    expect(later.join('\n')).toMatch(/an earlier project write has an unknown outcome/u);
    expect(account.fake.buckets.has(projectLockBucket(NAMES))).toBe(true);
    expect(warnings.join('\n')).toMatch(/retained the project lock/u);
    // Taken by the account, whatever the run was told.
    expect(account.fake.scripts.has(OWNER)).toBe(true);
  });

  describe('a mark that records an owner', () => {
    const recorded = { [BINDING]: { worker: OWNER, claim: 'claim-1', namespaceId: 'namespace-1' } };

    // The version of the CLI that makes an owner is not the only one that will meet its mark.
    it('as a version of its own is refused by every command of this one, which changes nothing', async () => {
      const dir = await deployed();
      plantOwner();
      await rewriteMark((mark) => {
        mark['v'] = 2;
        mark['durableObjects'] = recorded;
      });
      const before = await holdings(account);

      await expect(destroy(dir)).resolves.toBe(1);
      await expect(
        runRollback({ projectDir: dir, to: undefined }, account.credentials, account.io),
      ).resolves.toBe(1);

      buildIn(dir);

      await expect(
        runDeploy(deployOptions(dir), account.credentials, account.io),
      ).resolves.not.toBe(0);
      expect(errors.join('\n')).toMatch(/was not made by upwind deploy for shop/u);
      await expect(holdings(account)).resolves.toStrictEqual(before);
    });

    it('inside the mark this version reads is forgotten by its destroy, the owner left behind', async () => {
      const dir = await deployed();
      plantOwner();
      await rewriteMark((mark) => {
        mark['made'] = {
          ...(mark['made'] as Record<string, string>),
          [`do:${BINDING}`]: 'namespace-1',
        };
      });

      await expect(destroy(dir)).resolves.toBe(0);
      await expect(holdings(account)).resolves.toStrictEqual({
        scripts: [OWNER],
        buckets: [],
        objects: [],
        mark: undefined,
      });
    });
  });
});
