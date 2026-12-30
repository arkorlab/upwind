import { createId } from '@stayingupwind/core/util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createCloudflareClient } from '../../src/deploy/cloudflare/client.ts';
import { STATIC_ASSETS_TAG } from '../../src/deploy/cloudflare/static-assets.ts';
import { createWorker } from '../../src/deploy/cloudflare/workers.ts';
import { runDeploy } from '../../src/deploy/command.ts';
import { runDestroy } from '../../src/deploy/destroy.ts';
import { functionScriptName, projectNames } from '../../src/deploy/names.ts';
import { projectLockBucket } from '../../src/deploy/project-lock.ts';
import { AGENT_PATHS, OWNER_KEY } from '../../src/deploy/workers/protocol.ts';
import {
  bucketKeys,
  buildIn,
  deployableProject,
  deployOptions,
  type LiveAccount,
  liveAccount,
  ownerMarkOf,
  ownWorker,
  rewriteOwnerMark,
  sorted,
} from './live-account.ts';

/**
 * `upwind destroy` against an account a deploy made things on (`live-account.ts`): what it deletes,
 * in what order, what it leaves, and what it refuses to touch.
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
const STORAGE = { UPWIND_KV: 'kv', UPWIND_D1: 'd1', UPWIND_R2: 'r2' } as const;

/** A Worker of the static site's name put on the account, tagged as it is said to be; its ID. */
function staticWorker(account: LiveAccount, tags: readonly string[]): Promise<string> {
  const client = createCloudflareClient({ apiToken: 'token', fetch: account.io.fetch });
  const scope = { client, accountId: 'account-1' };
  return createWorker(scope, NAMES.staticSite, { enabled: true, previews_enabled: false }, tags);
}

/** What was written to the account since its request `from`, each as its method and path. */
function writes(account: LiveAccount, from: number): readonly string[] {
  return account.fake.requests
    .slice(from)
    .filter((request) => request.method !== 'GET')
    .map(({ method, path }) => `${method} ${path.replace(/^\/accounts\/[^/]+/u, '')}`);
}

describe('`upwind destroy`', () => {
  let account: LiveAccount;
  let printed: string[];
  let errors: string[];

  beforeEach(async () => {
    account = await liveAccount(PROJECT);
    printed = [];
    errors = [];
    vi.spyOn(console, 'log').mockImplementation((text: string) => {
      printed.push(text);
    });
    vi.spyOn(console, 'error').mockImplementation((text: string) => {
      errors.push(text);
    });
  }, 60_000);

  afterEach(async () => {
    vi.restoreAllMocks();
    await account.dispose();
  });

  /** A project with a deployment live on the account. */
  async function deployed(deploy?: unknown, packageName?: string): Promise<string> {
    const dir = await deployableProject(PROJECT, deploy, packageName);
    buildIn(dir);

    await expect(runDeploy(deployOptions(dir), account.credentials, account.io)).resolves.toBe(0);

    return dir;
  }

  const destroy = (
    dir: string,
    options: { yes?: boolean; includeStorage?: boolean; fetch?: typeof fetch } = {},
  ) => {
    return runDestroy(
      {
        projectDir: dir,
        yes: options.yes ?? true,
        includeStorage: options.includeStorage ?? false,
      },
      account.credentials,
      { ...account.io, fetch: options.fetch ?? account.io.fetch },
    );
  };

  /** What the account holds of the project: its Workers, namespaces, databases and buckets. */
  async function holdings(): Promise<unknown> {
    const { fake } = account;
    return {
      scripts: sorted(fake.scripts.keys()),
      namespaces: sorted([...fake.kv.values()].map((namespace) => namespace.title)),
      databases: sorted([...fake.d1.values()].map((database) => database.name)),
      buckets: sorted(fake.buckets.keys()),
      objects: await bucketKeys(account),
    };
  }

  it('deletes everything a deploy made, the owner mark the last thing in the bucket', async () => {
    const dir = await deployed();
    const { fake } = account;
    const from = fake.requests.length;

    await expect(destroy(dir)).resolves.toBe(0);
    expect(errors).toStrictEqual([]);
    await expect(holdings()).resolves.toStrictEqual({
      scripts: [],
      namespaces: [],
      databases: [],
      buckets: [],
      objects: [],
    });

    const deletions = fake.requests
      .slice(from)
      .filter((request) => request.method === 'DELETE')
      .map((request) => request.path.replace(/^\/accounts\/[^/]+/u, ''));

    // The site goes first, and the mark goes after everything it vouched for but its bucket.
    expect(deletions[0]).toBe(`/workers/scripts/${NAMES.edge}`);
    expect(deletions.slice(-3)).toStrictEqual([
      `/r2/buckets/${NAMES.artifactsBucket}/objects/${OWNER_KEY}`,
      `/r2/buckets/${NAMES.artifactsBucket}`,
      `/r2/buckets/${projectLockBucket(NAMES)}`,
    ]);
  });

  it('finds nothing left to do the second time', async () => {
    const dir = await deployed();

    await expect(destroy(dir)).resolves.toBe(0);

    const { fake } = account;
    const from = fake.requests.length;

    await expect(destroy(dir)).resolves.toBe(0);
    expect(
      fake.requests
        .slice(from)
        .filter((request) => request.method !== 'GET' && request.method !== 'DELETE')
        .map(({ method, path }) => ({ method, path })),
    ).toStrictEqual([{ method: 'POST', path: '/accounts/account-1/r2/buckets' }]);
    expect(sorted(fake.scripts.keys())).toStrictEqual([]);
  });

  it('deletes nothing without --yes', async () => {
    const dir = await deployed();
    const before = await holdings();

    await expect(destroy(dir, { yes: false })).resolves.toBe(1);
    expect(errors.join('\n')).toMatch(/run it with --yes/u);
    await expect(holdings()).resolves.toStrictEqual(before);
  });

  it('deletes nothing of a bucket a deploy did not make', async () => {
    const dir = await deployableProject(PROJECT);
    account.fake.buckets.set(NAMES.artifactsBucket, new Map());
    const bucket = await account.stack.mf.getR2Bucket('ARTIFACTS', 'agent');
    await bucket.put('theirs.txt', 'somebody else');

    await expect(destroy(dir)).resolves.toBe(1);
    expect(errors.join('\n')).toMatch(/was not made by upwind deploy for shop/u);
    expect(account.fake.buckets.has(NAMES.artifactsBucket)).toBe(true);
    await expect(bucketKeys(account)).resolves.toStrictEqual(['theirs.txt']);
  });

  it("deletes nothing of another package's project, unless the configuration names it", async () => {
    await deployed(undefined, '@acme/shop');
    const before = await holdings();
    const unnamed = await deployableProject(PROJECT, undefined, '@other/shop');

    await expect(destroy(unnamed)).resolves.toBe(1);
    expect(errors.join('\n')).toMatch(
      /nothing is destroyed: the project shop was last deployed by the package @acme\/shop, and this is the package @other\/shop/u,
    );
    await expect(holdings()).resolves.toStrictEqual(before);

    const named = await deployableProject(PROJECT, { name: PROJECT }, '@other/shop');

    await expect(destroy(named)).resolves.toBe(0);
    expect(printed).toContain(
      'upwind: shop was last deployed by the package @acme/shop, and this is the package @other/shop: deploy.name says it is the same project',
    );
    await expect(holdings()).resolves.toMatchObject({ scripts: [], buckets: [] });
  });

  it("leaves the application's storage recorded as its package's", async () => {
    await deployed({ storage: STORAGE }, '@acme/shop');
    const theirs = await deployableProject(PROJECT, undefined, '@other/shop');
    const ours = await deployableProject(PROJECT, { storage: STORAGE }, '@acme/shop');

    await expect(destroy(ours)).resolves.toBe(0);
    await expect(ownerMarkOf(account)).resolves.toMatchObject({
      project: PROJECT,
      package: '@acme/shop',
    });

    // Nothing of the project is live, and its data is still not another package's to take up.
    buildIn(theirs);

    await expect(runDeploy(deployOptions(theirs), account.credentials, account.io)).resolves.toBe(
      1,
    );
  });

  it("deletes no Worker of a person's own under a name an earlier destroy freed", async () => {
    const dir = await deployed({ storage: STORAGE });

    await expect(destroy(dir)).resolves.toBe(0);

    const theirs = [ownWorker(account, NAMES.cache), ownWorker(account, NAMES.agent)];
    const before = await holdings();

    await expect(destroy(dir, { includeStorage: true })).resolves.toBe(1);
    expect(errors.join('\n')).toContain('upwind: nothing is destroyed: the Worker shop-');

    for (const script of theirs) {
      expect(errors.join('\n')).toContain(
        `the Worker ${script.name} is already on the account, and was not made by upwind deploy for shop`,
      );
      expect(account.fake.scripts.get(script.name)).toBe(script);
      expect(script.versions).toHaveLength(1);
    }

    await expect(holdings()).resolves.toStrictEqual(before);
  });

  it("deletes nothing where a Worker named as a Function is a person's own", async () => {
    const dir = await deployed();
    const name = functionScriptName(PROJECT, createId('dpl'), 'app');
    ownWorker(account, name);
    const before = await holdings();

    await expect(destroy(dir)).resolves.toBe(1);
    expect(errors.join('\n')).toContain(`nothing is destroyed: the Worker ${name} is already on`);
    await expect(holdings()).resolves.toStrictEqual(before);
  });

  it('deletes nothing where the agent that empties the bucket cannot be reached', async () => {
    const dir = await deployed();
    const before = await holdings();
    account.fake.subdomain = undefined;

    await expect(destroy(dir)).resolves.toBe(1);
    expect(errors.join('\n')).toMatch(/no workers\.dev subdomain/u);
    await expect(holdings()).resolves.toStrictEqual(before);
  });

  it.each([
    { how: 'refuses to', status: 400, why: 'answered 400 to POST /v1/purge', locked: false },
    { how: 'fails to', status: 500, why: 'with an unknown outcome', locked: true },
  ])(
    'leaves no agent that would still delete where it $how empty the bucket',
    async ({ status, why, locked }) => {
      const dir = await deployed();
      const { fake } = account;
      vi.spyOn(console, 'warn').mockImplementation(() => {
        // A write with an unknown outcome keeps the project lock, and says so.
      });
      const agent = fake.workersDev.get(NAMES.agent);
      let failing = true;
      const keys: string[] = [];
      fake.workersDev.set(NAMES.agent, (request, version, script) => {
        if (failing && new URL(request.url).pathname === AGENT_PATHS.purge) {
          keys.push(...script.secrets.values());
          return new Response('the bucket would not', { status });
        }
        return agent?.(request, version, script) ?? new Response(null, { status: 404 });
      });

      await expect(destroy(dir)).rejects.toThrow(why);
      expect(keys).toHaveLength(1);
      expect(fake.scripts.has(NAMES.agent)).toBe(false);
      expect(fake.buckets.has(projectLockBucket(NAMES))).toBe(locked);

      // Run again once the bucket can be emptied, and the lock kept is removed by hand.
      failing = false;
      fake.buckets.delete(projectLockBucket(NAMES));

      await expect(destroy(dir)).resolves.toBe(0);
      await expect(holdings()).resolves.toMatchObject({ scripts: [], buckets: [] });
    },
  );

  it("leaves the application's storage, and the record a deploy takes it up again by", async () => {
    const dir = await deployed({ storage: STORAGE });
    const kept = (await holdings()) as { databases: string[]; buckets: string[] };

    await expect(destroy(dir)).resolves.toBe(0);
    expect(printed.join('\n')).toMatch(/storage is left as it is/u);
    // The bucket holds the mark and nothing else, and every Worker and namespace of its own is gone.
    await expect(holdings()).resolves.toStrictEqual({
      scripts: [],
      namespaces: [`upwind:${PROJECT}:kv:UPWIND_KV`],
      databases: kept.databases,
      buckets: kept.buckets,
      objects: [OWNER_KEY],
    });

    buildIn(dir);

    await expect(runDeploy(deployOptions(dir), account.credentials, account.io)).resolves.toBe(0);
    await expect(holdings()).resolves.toMatchObject({
      databases: kept.databases,
      buckets: kept.buckets,
    });
  });

  it('takes up again a destroy that stopped after the namespaces of its own went', async () => {
    const dir = await deployed({ storage: STORAGE });
    // A database that will not go, the first time: after the namespaces of the project's own did.
    // Refused rather than broken, which a deploy does not ask again.
    account.fake.fail({ method: 'DELETE', path: /\/d1\/database\/[^/]+$/u }, 400);

    await expect(destroy(dir, { includeStorage: true })).rejects.toThrow('injected');
    await expect(holdings()).resolves.toMatchObject({ namespaces: [] });
    await expect(ownerMarkOf(account)).resolves.toMatchObject({
      made: { [NAMES.edgeStateTitle]: expect.any(String) as unknown },
    });

    // An upload that binds what the account no longer holds is refused, as Cloudflare refuses it:
    // the agent that empties the bucket again binds none of what went.
    account.fake.checkBindings = true;

    await expect(destroy(dir, { includeStorage: true })).resolves.toBe(0);
    await expect(holdings()).resolves.toStrictEqual({
      scripts: [],
      namespaces: [],
      databases: [],
      buckets: [],
      objects: [],
    });
  });

  it('deletes the stores a stopped deploy made and never recorded', async () => {
    const dir = await deployed({ storage: STORAGE });
    // As a deploy that stopped after making them, before writing down what each was made as.
    await rewriteOwnerMark(account, (mark) => {
      for (const name of [NAMES.edgeStateTitle, 'kv:UPWIND_KV']) {
        Reflect.deleteProperty(mark.made, name);
        mark.pending.push(name);
      }
    });

    await expect(destroy(dir, { includeStorage: true })).resolves.toBe(0);
    await expect(holdings()).resolves.toStrictEqual({
      scripts: [],
      namespaces: [],
      databases: [],
      buckets: [],
      objects: [],
    });
  });

  it('keeps in its record the stores a stopped deploy made, where it leaves them', async () => {
    const dir = await deployed({ storage: STORAGE });
    let kv: string | undefined;
    for (const namespace of account.fake.kv.values()) {
      if (namespace.title === `upwind:${PROJECT}:kv:UPWIND_KV`) {
        kv = namespace.id;
      }
    }
    await rewriteOwnerMark(account, (mark) => {
      Reflect.deleteProperty(mark.made, 'kv:UPWIND_KV');
      mark.pending.push('kv:UPWIND_KV');
    });

    await expect(destroy(dir)).resolves.toBe(0);
    await expect(ownerMarkOf(account)).resolves.toMatchObject({
      made: { 'kv:UPWIND_KV': kv },
      pending: [],
    });
    await expect(holdings()).resolves.toMatchObject({
      namespaces: [`upwind:${PROJECT}:kv:UPWIND_KV`],
    });
  });

  it('writes the owner mark back where the bucket could not be deleted after it', async () => {
    const dir = await deployed();
    account.fake.fail({ method: 'DELETE', path: `/r2/buckets/${NAMES.artifactsBucket}` }, 400);

    await expect(destroy(dir)).rejects.toThrow('injected');
    expect(account.fake.buckets.has(NAMES.artifactsBucket)).toBe(true);
    await expect(ownerMarkOf(account)).resolves.toMatchObject({ project: PROJECT });

    await expect(destroy(dir)).resolves.toBe(0);
    await expect(holdings()).resolves.toStrictEqual({
      scripts: [],
      namespaces: [],
      databases: [],
      buckets: [],
      objects: [],
    });
  });

  it("deletes the application's storage with --include-storage", async () => {
    const dir = await deployed({ storage: STORAGE });

    await expect(destroy(dir, { includeStorage: true })).resolves.toBe(0);
    await expect(holdings()).resolves.toStrictEqual({
      scripts: [],
      namespaces: [],
      databases: [],
      buckets: [],
      objects: [],
    });
    expect(printed.join('\n')).not.toMatch(/storage is left/u);
  });

  describe('the static site', () => {
    it('goes with everything else a deploy made, which a deploy beside it was never stopped by', async () => {
      const id = await staticWorker(account, [STATIC_ASSETS_TAG]);
      const dir = await deployed();
      const from = account.fake.requests.length;

      await expect(destroy(dir)).resolves.toBe(0);
      expect(writes(account, from)).toContain(`DELETE /workers/workers/${id}`);
      await expect(holdings()).resolves.toStrictEqual({
        scripts: [],
        namespaces: [],
        databases: [],
        buckets: [],
        objects: [],
      });
    });

    it('goes where it is all there is of the project', async () => {
      const dir = await deployableProject(PROJECT);
      await staticWorker(account, [STATIC_ASSETS_TAG]);

      await expect(destroy(dir)).resolves.toBe(0);
      expect(errors).toStrictEqual([]);
      expect(printed.join('\n')).toMatch(/deleted shop-static, the static site/u);
      expect(sorted(account.fake.scripts.keys())).toStrictEqual([]);
      expect(sorted(account.fake.buckets.keys())).toStrictEqual([]);
    });

    it('needs no KV access to delete only the static site under the project lock', async () => {
      const dir = await deployableProject(PROJECT);
      const id = await staticWorker(account, [STATIC_ASSETS_TAG]);
      account.fake.fail({ path: /\/storage\/kv\/namespaces/u }, 403, { times: Infinity });
      const from = account.fake.requests.length;

      await expect(destroy(dir)).resolves.toBe(0);
      expect(account.fake.requests.slice(from).map(({ path }) => path)).not.toContain(
        '/accounts/account-1/storage/kv/namespaces',
      );
      expect(writes(account, from)).toStrictEqual([
        'POST /r2/buckets',
        `DELETE /workers/workers/${id}`,
        `DELETE /r2/buckets/${projectLockBucket(NAMES)}`,
      ]);
      expect(account.fake.scripts.has(NAMES.staticSite)).toBe(false);
    });

    it('leaves both Workers when the standard Worker has no bucket to prove ownership', async () => {
      const dir = await deployableProject(PROJECT);
      await staticWorker(account, [STATIC_ASSETS_TAG]);
      ownWorker(account, NAMES.edge);

      await expect(destroy(dir)).resolves.toBe(1);
      expect(errors.join('\n')).toContain('no shop-artifacts');
      expect(sorted(account.fake.scripts.keys())).toStrictEqual([NAMES.edge, NAMES.staticSite]);
    });

    it('still stops before deleting either site when a standard project cannot list KV', async () => {
      const dir = await deployed();
      await staticWorker(account, [STATIC_ASSETS_TAG]);
      account.fake.fail({ path: /\/storage\/kv\/namespaces/u }, 403, { times: Infinity });
      const from = account.fake.requests.length;

      await expect(destroy(dir)).rejects.toThrow(/403/u);
      expect(writes(account, from)).toStrictEqual([
        'POST /r2/buckets',
        `DELETE /r2/buckets/${projectLockBucket(NAMES)}`,
      ]);
    });

    it('goes from an account whose R2 is refused, where nothing else of the project is', async () => {
      const dir = await deployableProject(PROJECT);
      const id = await staticWorker(account, [STATIC_ASSETS_TAG]);
      account.fake.fail({ path: /\/r2\/buckets/u }, 403, { times: Infinity });
      const from = account.fake.requests.length;

      await expect(destroy(dir)).resolves.toBe(0);
      expect(writes(account, from)).toStrictEqual([
        'POST /r2/buckets',
        `DELETE /workers/workers/${id}`,
      ]);
      expect(printed.join('\n')).toContain('nothing else of shop was found, and R2, ');
    });

    /** A project may have storage left and no Worker: only the bucket's record says so. */
    it('goes alone where R2 is refused and the storage was to go too', async () => {
      const dir = await deployed({ storage: STORAGE });

      await expect(destroy(dir)).resolves.toBe(0);

      await staticWorker(account, [STATIC_ASSETS_TAG]);
      account.fake.fail({ path: /\/r2\/buckets/u }, 403, { times: Infinity });

      await expect(destroy(dir, { includeStorage: true })).resolves.toBe(1);
      expect(printed.join('\n')).toContain('deleted shop-static, the static site');
      expect(printed.join('\n')).not.toMatch(/nothing else/u);
      expect(errors).toStrictEqual([
        expect.stringContaining("deleted none of the application's storage: only shop-artifacts, "),
      ]);
      expect(sorted(account.fake.scripts.keys())).toStrictEqual([]);
      expect(account.fake.d1.size).toBe(1);
    });

    it('goes alone where R2 is refused and other Workers have the project’s names', async () => {
      const dir = await deployed();
      const id = await staticWorker(account, [STATIC_ASSETS_TAG]);
      account.fake.fail({ path: /\/r2\/buckets/u }, 403, { times: Infinity });
      const from = account.fake.requests.length;

      // The project's own here, and as well somebody else's: only the bucket could say.
      await expect(destroy(dir)).resolves.toBe(1);
      expect(writes(account, from)).toStrictEqual([
        'POST /r2/buckets',
        `DELETE /workers/workers/${id}`,
      ]);
      expect(printed.join('\n')).toContain('deleted shop-static, the static site');
      expect(errors).toStrictEqual([
        expect.stringContaining(': only shop-artifacts, in R2, says whether a deploy of shop made'),
      ]);
      expect(errors[0]).toContain(NAMES.edge);
      await expect(destroy(dir)).rejects.toThrow(/could not acquire the project lock/u);
      expect(account.fake.scripts.has(NAMES.edge)).toBe(true);
    });

    it('goes alone where another Worker has its name by the time it is deleted', async () => {
      const dir = await deployableProject(PROJECT);
      await staticWorker(account, [STATIC_ASSETS_TAG]);
      const { fetch } = account.fake;

      await expect(
        destroy(dir, {
          fetch: async (input, init) => {
            if (init?.method === 'DELETE' && account.fake.scripts.delete(NAMES.staticSite)) {
              await staticWorker(account, ['theirs']);
            }
            return fetch(input, init);
          },
        }),
      ).resolves.toBe(0);
      expect(account.fake.scripts.get(NAMES.staticSite)?.tags).toStrictEqual(['theirs']);
    });

    it('is not touched while another command holds the project', async () => {
      const dir = await deployableProject(PROJECT);
      await staticWorker(account, [STATIC_ASSETS_TAG]);
      account.fake.buckets.set(projectLockBucket(NAMES), new Map());

      await expect(destroy(dir)).rejects.toThrow(/could not acquire the project lock/u);
      expect(sorted(account.fake.scripts.keys())).toStrictEqual([NAMES.staticSite]);
    });

    it('is not what an account whose R2 is refused is said to hold where it has none', async () => {
      const dir = await deployableProject(PROJECT);
      account.fake.fail({ path: /\/r2\/buckets/u }, 403, { times: Infinity });

      await expect(destroy(dir)).rejects.toThrow(/could not acquire the project lock/u);
      expect(printed.join('\n')).not.toMatch(/nothing else/u);
    });

    it('is left where its name is somebody else’s Worker, and said to be', async () => {
      const dir = await deployableProject(PROJECT);
      await staticWorker(account, ['theirs']);

      await expect(destroy(dir)).resolves.toBe(0);
      expect(printed.join('\n')).toMatch(/left shop-static as it is: it does not carry the tag/u);
      expect(sorted(account.fake.scripts.keys())).toStrictEqual([NAMES.staticSite]);
    });

    it('is passed over without a word where there is none', async () => {
      const dir = await deployed();

      await expect(destroy(dir)).resolves.toBe(0);
      expect(printed.join('\n')).not.toMatch(/static/u);
    });
  });
});
