import { describe, expect, it } from 'vitest';

import {
  type AccountView,
  type Deployer,
  OWNER_KEY,
  readAccount,
  resolveAccount,
} from '../../src/deploy/account.ts';
import { createCloudflareClient } from '../../src/deploy/cloudflare/client.ts';
import { projectNames } from '../../src/deploy/names.ts';
import { infraTag } from '../../src/deploy/uploads.ts';
import { LONG_AGO, scriptOf, uploadVersion } from './edge-history.ts';
import { fakeCloudflare } from './fake-cloudflare.ts';

function scopeOf(fake: ReturnType<typeof fakeCloudflare>) {
  return {
    client: createCloudflareClient({ apiToken: 'token', fetch: fake.fetch }),
    accountId: 'account-1',
  };
}

const NAMES = projectNames('shop');
/** A package the project is named after, by no configuration. */
const BY: Deployer = { file: undefined, named: false, packageName: 'shop' };

function mark(
  project: string,
  made: Record<string, string> = {},
  extra: Record<string, unknown> = {},
): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ v: 1, project, made, ...extra }));
}

/** The account of a project whose mark says this beside its name, read by another package. */
async function readBy(
  by: Partial<Deployer>,
  extra: Record<string, unknown>,
  project = 'shop',
): Promise<AccountView> {
  const fake = fakeCloudflare();
  fake.buckets.set(
    NAMES.artifactsBucket,
    new Map([[OWNER_KEY, { bytes: mark(project, {}, extra), contentType: 'application/json' }]]),
  );
  return readAccount(scopeOf(fake), NAMES, { ...BY, packageName: '@other/shop', ...by });
}

const OURS = { package: '@acme/shop' };

describe('reading the account', () => {
  it('finds the only account the token reaches, and refuses to guess between several', async () => {
    const fake = fakeCloudflare();
    const { client } = scopeOf(fake);

    await expect(resolveAccount(client, undefined)).resolves.toBe('account-1');
    await expect(resolveAccount(client, 'named')).resolves.toBe('named');

    fake.accounts.push({ id: 'account-2', name: 'Another' });

    await expect(resolveAccount(client, undefined)).rejects.toThrow(/reaches 2 accounts/u);
  });

  it('sees an account the project was never deployed to', async () => {
    const fake = fakeCloudflare();
    fake.scripts.set('unrelated', {
      name: 'unrelated',
      versions: [],
      deployments: [],
      subdomain: { enabled: true, previews_enabled: true },
      migrationTag: undefined,
      secrets: new Map(),
    });
    const view = await readAccount(scopeOf(fake), NAMES, BY);

    expect(view).toMatchObject({
      subdomain: 'example',
      workers: 1,
      projectWorkers: [],
      bucket: undefined,
      live: undefined,
      problems: [],
    });
  });

  it('refuses an account with no workers.dev subdomain, where a deploy reaches it', async () => {
    const fake = fakeCloudflare();
    fake.subdomain = undefined;
    const view = await readAccount(scopeOf(fake), NAMES, BY);

    expect(view.subdomain).toBeUndefined();
    expect(view.problems).toStrictEqual([expect.stringMatching(/no workers\.dev subdomain/u)]);
  });

  it("refuses a bucket of the project's name that the deploy did not make for it", async () => {
    const fake = fakeCloudflare();
    fake.buckets.set(NAMES.artifactsBucket, new Map());

    expect((await readAccount(scopeOf(fake), NAMES, BY)).problems).toStrictEqual([
      expect.stringMatching(/was not made by upwind deploy for shop/u),
    ]);

    fake.buckets.set(
      NAMES.artifactsBucket,
      new Map([[OWNER_KEY, { bytes: mark('other'), contentType: 'application/json' }]]),
    );

    expect((await readAccount(scopeOf(fake), NAMES, BY)).problems).toHaveLength(1);
  });

  it('says how to clear a bucket of its name that holds no mark, and whose a marked one is', async () => {
    const fake = fakeCloudflare();
    fake.buckets.set(NAMES.artifactsBucket, new Map());
    const [unmarked] = (await readAccount(scopeOf(fake), NAMES, BY)).problems;

    expect(unmarked).toContain('it holds no owner mark');
    expect(unmarked).toContain(
      'If a deploy of shop stopped as it made the bucket, the bucket holds nothing; delete it, and run again',
    );

    fake.buckets.set(
      NAMES.artifactsBucket,
      new Map([[OWNER_KEY, { bytes: mark('other'), contentType: 'application/json' }]]),
    );
    const [marked] = (await readAccount(scopeOf(fake), NAMES, BY)).problems;

    expect(marked).toContain('was not made by upwind deploy for shop but for other');
    expect(marked).not.toContain('delete it');
  });

  it('accepts what it made, and refuses a namespace of its title that it did not', async () => {
    const fake = fakeCloudflare();
    fake.kv.set('kv-mine', { id: 'kv-mine', title: NAMES.edgeStateTitle });
    fake.kv.set('kv-theirs', { id: 'kv-theirs', title: NAMES.cacheStateTitle });
    fake.buckets.set(
      NAMES.artifactsBucket,
      new Map([
        [
          OWNER_KEY,
          {
            bytes: mark('shop', { [NAMES.edgeStateTitle]: 'kv-mine' }),
            contentType: 'application/json',
          },
        ],
      ]),
    );
    const view = await readAccount(scopeOf(fake), NAMES, BY);

    expect(view.owner?.project).toBe('shop');
    expect(view.problems).toStrictEqual([
      expect.stringMatching(/KV namespace upwind:shop:cache-state is already on the account/u),
    ]);
  });

  it('knows the Workers its workflows run on by what was uploaded to them, as its others', async () => {
    const fake = fakeCloudflare();
    fake.buckets.set(
      NAMES.artifactsBucket,
      new Map([[OWNER_KEY, { bytes: mark('shop'), contentType: 'application/json' }]]),
    );
    const world = [NAMES.workflow, NAMES.workflowDispatch];
    for (const name of world) {
      uploadVersion(fake, name, { tag: 'my own', createdOn: LONG_AGO });
    }
    const read = (workflows: boolean): Promise<AccountView> =>
      readAccount(scopeOf(fake), NAMES, BY, { workflows });

    const refused = world.map(
      (name) => expect.stringContaining(`the Worker ${name} is already on`) as unknown,
    );

    await expect(read(true)).resolves.toMatchObject({ projectWorkers: world, refusals: refused });
    // In nobody's way for a deploy that makes neither, and nothing of the project's to delete.
    await expect(read(false)).resolves.toMatchObject({ projectWorkers: [], problems: [] });

    for (const name of world) {
      uploadVersion(fake, name, { tag: infraTag('a script', {}), createdOn: LONG_AGO });
    }
    const theirsNoMore = { projectWorkers: world, refusals: [], problems: [] };

    await expect(read(true)).resolves.toMatchObject(theirsNoMore);
    await expect(read(false)).resolves.toMatchObject(theirsNoMore);
  });

  it('refuses a deploy over a World whose classes a newer upwind made, and over no other', async () => {
    const problemsOver = async (tag: string, migrationTag: string): Promise<readonly string[]> => {
      const fake = fakeCloudflare();
      fake.buckets.set(
        NAMES.artifactsBucket,
        new Map([[OWNER_KEY, { bytes: mark('shop'), contentType: 'application/json' }]]),
      );
      fake.scripts.set(NAMES.workflow, { ...scriptOf(NAMES.workflow), migrationTag });
      uploadVersion(fake, NAMES.workflow, { tag, createdOn: LONG_AGO });
      return (await readAccount(scopeOf(fake), NAMES, BY, { workflows: false })).problems;
    };
    const ours = infraTag('a script', {});

    await expect(problemsOver(ours, 'upwind-v1')).resolves.toStrictEqual([]);
    await expect(problemsOver(ours, 'upwind-v2')).resolves.toStrictEqual([
      `${NAMES.workflow} was deployed by a newer upwind than this one, which gave it Durable Object classes this one does not know (upwind-v2); deploy with that version or a later one`,
    ]);
    await expect(problemsOver(ours, 'upwind-vendor')).resolves.toStrictEqual([
      `${NAMES.workflow} has applied Durable Object migrations up to upwind-vendor, which no version of upwind deploy made; it is not this project's`,
    ]);
    // The application's own Worker of that name, which this deploy has no use for.
    await expect(problemsOver('my own', 'v2')).resolves.toStrictEqual([]);
  });

  describe('whose package the project is', () => {
    it("refuses another package's, naming both and what goes on", async () => {
      const { refusals, takenOver, problems } = await readBy({ file: 'upwind.jsonc' }, OURS);

      expect(refusals).toStrictEqual([
        "the project shop was last deployed by the package @acme/shop, and this is the package @other/shop, whose name comes to the same project name; set deploy.name in upwind.jsonc: to another name, to make this package a project of its own, or to 'shop', to go on with that project, as after renaming its package",
      ]);
      expect(problems).toStrictEqual(refusals);
      expect(takenOver).toBeUndefined();
    });

    it('goes on with it where the configuration names the project, and says whose it was', async () => {
      const { refusals, takenOver, problems } = await readBy({ named: true }, OURS);

      expect(refusals).toStrictEqual([]);
      expect(problems).toStrictEqual([]);
      expect(takenOver).toBe(
        'shop was last deployed by the package @acme/shop, and this is the package @other/shop: deploy.name says it is the same project',
      );
    });

    it.each([
      ['its own', { package: '@other/shop' }],
      ['one whose mark names no package, as 0.8.0 wrote it', {}],
      ['one whose mark names it in no way it reads', { package: 7 }],
    ])('goes on with %s', async (_, extra) => {
      await expect(readBy({}, extra)).resolves.toMatchObject({
        refusals: [],
        takenOver: undefined,
        problems: [],
      });
    });

    it('tells a package without a name from one with a name', async () => {
      const [refused] = (await readBy({}, { package: '' })).refusals;

      expect(refused).toContain(
        'was last deployed by a package without a name, and this is the package @other/shop',
      );
    });

    it("says of a bucket another project's mark is in only that it is that project's", async () => {
      const { refusals, problems } = await readBy({}, { package: '@acme/web' }, 'web');

      expect(refusals).toStrictEqual([]);
      expect(problems).toStrictEqual([expect.stringMatching(/for shop but for web/u)]);
    });
  });
});
