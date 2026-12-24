import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { parseDeployRequest } from '../../src/deploy/args.ts';
import { buildForDeploy } from '../../src/deploy/build.ts';
import { runDeploy } from '../../src/deploy/command.ts';
import { ownVersion } from '../../src/manifest.ts';
import * as output from '../../src/output.ts';
import { projectDir, writeBundle } from './bundle.ts';
import { fakeCloudflare } from './fake-cloudflare.ts';
import { projectWith } from './project.ts';
import { fileOf, staticBundle } from './static-site.ts';

/**
 * `upwind deploy --static-assets` against an account that answers as the test says: what it reaches,
 * in what order, and what it says of a deploy that stopped.
 */

vi.mock(import('../../src/deploy/build.ts'), async (original) => {
  return {
    ...(await original()),
    buildForDeploy: vi.fn(),
  };
});

const TAG = 'upwind-static-assets';
const SITE = 'my-shop-static';
const NO_SUCH_WORKER = 10_007;

const ok = (result: unknown): Response => Response.json({ success: true, result });
const failure = (status: number, code: number): Response =>
  Response.json({ success: false, errors: [{ code, message: 'failed' }] }, { status });
/** What the account says of the Worker of a site a deploy made. */
const ours = (): Response => ok({ id: 'worker-1', tags: [TAG] });
const none = (): Response => failure(404, NO_SUCH_WORKER);
const refusedConnection = (): Response => {
  throw new TypeError('fetch failed');
};

type Answer = () => Response;

/** What the account answers each step with; what a test does not name goes well. */
interface Account {
  readonly subdomain?: Answer;
  readonly worker?: Answer;
  readonly creation?: Answer;
  readonly session?: Answer;
  readonly upload?: Answer;
  readonly activation?: Answer;
}

interface Run {
  readonly code: number;
  /** What was asked of the account's Workers, each as its method and the rest of its path. */
  readonly requests: readonly string[];
  readonly fields: Readonly<Record<string, unknown>>;
}

const READ = `GET workers/${SITE}`;
const MAKE = 'POST workers';
const SEND = `POST scripts/${SITE}/assets-upload-session`;
/** What publishes the site and what gives it its address: each names the Worker by its ID. */
const PUBLISH = 'POST workers/worker-1/versions?deploy=true';
const ACTIVATE = 'PATCH workers/worker-1';

/** Everything a deploy asks of the account: what of it a test may answer, and what it says else. */
const ASKED: Readonly<Record<string, readonly [step: keyof Account, usual: Answer]>> = {
  'GET subdomain': ['subdomain', () => ok({ subdomain: 'team' })],
  [READ]: ['worker', none],
  [MAKE]: ['creation', () => ok({ id: 'worker-1' })],
  [SEND]: ['session', () => ok({ jwt: 'done', buckets: [] })],
  [PUBLISH]: ['upload', () => ok({ id: 'version-2' })],
  [ACTIVATE]: ['activation', () => ok({ id: 'worker-1' })],
};

/** What the account answers a request with. */
function answerOf(account: Account, asked: string): Response {
  const step = ASKED[asked];
  if (step === undefined) {
    throw new Error(`the deploy asked for ${asked}`);
  }
  const [name, usual] = step;
  return (account[name] ?? usual)();
}

/** A deploy of the site, against the account: one that answers as said, or one that answers itself. */
async function deploy(
  account: Account | typeof fetch = {},
  options: {
    readonly args?: readonly string[];
    readonly config?: unknown;
    readonly change?: (dir: string) => Partial<DeploymentBundle>;
    readonly loggedOut?: boolean;
    readonly exitCode?: number;
  } = {},
): Promise<Run> {
  const dir = projectWith({
    dir: projectDir(),
    adapterVersion: await ownVersion(),
    ...(options.config !== undefined && { config: options.config }),
  });
  writeBundle(dir, staticBundle(dir, options.change?.(dir)));
  vi.mocked(buildForDeploy)
    .mockReset()
    .mockResolvedValue(
      options.exitCode === undefined
        ? { deploymentId: 'dpl_static' }
        : { exitCode: options.exitCode },
    );
  const command = parseDeployRequest([dir, '--static-assets', ...(options.args ?? [])]);
  if (command.answer !== undefined) {
    throw new Error('expected a deploy');
  }
  const requests: string[] = [];
  const fields: Record<string, unknown> = {};
  vi.spyOn(output, 'setJson').mockImplementation((values) => {
    Object.assign(fields, values);
  });
  const code = await runDeploy(
    command.options,
    options.loggedOut === true ? undefined : { apiToken: 'mock', accountId: 'test' },
    {
      sleep: () => Promise.resolve(),
      fetch: async (input, init) => {
        await Promise.resolve();
        const request = new Request(input, init);
        const { pathname, search } = new URL(request.url);
        const asked = `${request.method} ${pathname.replace(/^.*\/test\/workers\//u, '')}${search}`;
        requests.push(asked);
        return typeof account === 'function' ? account(request) : answerOf(account, asked);
      },
    },
  );
  return { code, requests, fields };
}

describe('`upwind deploy --static-assets`', () => {
  let printed: string[];

  beforeEach(() => {
    printed = [];
    const print = (text: string): void => {
      printed.push(text);
    };
    vi.spyOn(console, 'log').mockImplementation(print);
    vi.spyOn(console, 'warn').mockImplementation(print);
    vi.spyOn(console, 'error').mockImplementation(print);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('puts one Worker on the account, and says where it is', async () => {
    await expect(deploy()).resolves.toMatchObject({
      code: 0,
      requests: ['GET subdomain', READ, MAKE, SEND, PUBLISH, ACTIVATE],
      fields: {
        stage: 'deployed',
        project: 'my-shop',
        deploymentId: 'dpl_static',
        url: `https://${SITE}.team.workers.dev`,
        warnings: [],
        plan: {
          workerName: SITE,
          pages: 1,
          accountRead: true,
          resources: { workers: 1, kv: 0, r2: 0 },
        },
      },
    });
    expect(printed.join('\n')).toContain(
      `the site is published at https://${SITE}.team.workers.dev`,
    );
  });

  /** Published before, or left with nothing in it by a deploy that stopped: it is asked the same. */
  it('gives the Worker a deploy made before a new version', async () => {
    await expect(deploy({ worker: ours })).resolves.toMatchObject({
      code: 0,
      requests: ['GET subdomain', READ, SEND, PUBLISH, ACTIVATE],
      fields: { stage: 'deployed' },
    });
  });

  it('leaves the Worker tagged as a deploy’s, with every deploy a version of it', async () => {
    const fake = fakeCloudflare({ accountId: 'test' });
    const reach: unknown[] = [];
    const account: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      reach.push(fake.scripts.get(SITE)?.subdomain);
      return fake.fetch(request);
    };

    await expect(deploy(account)).resolves.toMatchObject({ code: 0 });

    const id = fake.scripts.get(SITE)?.id;

    // Closed from when it is made until its first version is there.
    expect(reach.slice(-3)).toStrictEqual(
      Array.from({ length: 3 }, () => ({ enabled: false, previews_enabled: false })),
    );
    await expect(deploy(account)).resolves.toMatchObject({ code: 0 });
    expect([...fake.scripts.keys()]).toStrictEqual([SITE]);

    const site = fake.scripts.get(SITE);

    expect(site).toMatchObject({
      id,
      tags: [TAG],
      subdomain: { enabled: true, previews_enabled: false },
    });
    expect(site?.versions).toHaveLength(2);
    expect(site?.deployments.map(({ versions }) => versions[0]?.version_id)).toStrictEqual(
      site?.versions.map((version) => version.id),
    );
  });

  it.each([
    ['took the name since it was read', () => failure(409, 10_021)],
    ['may have been made, with no answer', refusedConnection],
  ])('sends nothing to a Worker that %s', async (_what, creation) => {
    const run = await deploy({ creation });

    expect(run).toMatchObject({
      code: 1,
      fields: {
        stage: 'deploying',
        problems: [expect.stringContaining(`nothing was published: making ${SITE} failed: `)],
      },
    });
    expect(run.requests.at(-1)).toBe(MAKE);
  });

  /** `upwind destroy` takes no part in a static deploy, whose upload does not make the site again. */
  it.each([
    ['a first deploy’s, while its files were sent', { upload: none }],
    ['one published before, while its files were sent', { worker: ours, upload: none }],
  ])('leaves a site destroyed that was destroyed: %s', async (_when, account) => {
    const run = await deploy(account);

    expect(run).toMatchObject({
      code: 1,
      fields: {
        stage: 'deploying',
        problems: [
          `nothing was published: ${SITE} was deleted while this deploy ran. Deploy again to make it anew, unless another Worker has its name now`,
        ],
      },
    });
    expect(run.requests).not.toContain(ACTIVATE);
  });

  /** The files take minutes to send, and nothing keeps the name for this deploy meanwhile. */
  it.each([
    ['published', 3, 'deploying'],
    ['given its address', 4, 'activation-failed'],
  ])('leaves another Worker that has the name by the time the site is %s', async (_, at, stage) => {
    const fake = fakeCloudflare({ accountId: 'test' });
    const closed = { enabled: false, previews_enabled: false };
    const theirs = { name: SITE, id: 'theirs', migrationTag: undefined, secrets: new Map() };
    let writes = 0;
    const run = await deploy((input, init) => {
      const request = new Request(input, init);
      writes += request.method === 'GET' ? 0 : 1;
      if (writes === at) {
        fake.scripts.set(SITE, { ...theirs, versions: [], deployments: [], subdomain: closed });
      }
      return fake.fetch(request);
    });

    expect(writes).toBe(at);
    expect(fake.scripts.get(SITE)).toStrictEqual({
      ...theirs,
      versions: [],
      deployments: [],
      subdomain: { enabled: false, previews_enabled: false },
    });
    expect(run).toMatchObject({
      code: 1,
      fields: {
        stage,
        problems: [expect.stringContaining(`${SITE} was deleted while this deploy ran. `)],
      },
    });
  });

  it.each([
    ['no error code', () => Response.json({ success: false, errors: [] }, { status: 404 })],
    ['another 404', () => failure(404, 999)],
    ['a refusal', () => failure(403, NO_SUCH_WORKER)],
    ['another Worker', () => ok({ id: 'worker-1', tags: ['other'] })],
    ['tags as text', () => ok({ id: 'worker-1', tags: TAG })],
    ['a list that is not all tags', () => ok({ id: 'worker-1', tags: [TAG, null] })],
    ['an empty tag', () => ok({ id: 'worker-1', tags: [TAG, ''] })],
    ['no tags', () => ok({ id: 'worker-1' })],
    ['no ID', () => ok({ tags: [TAG] })],
    ['nothing said of it', () => ok(null)],
  ])('writes nothing where the name may be somebody else’s: %s', async (_what, worker) => {
    await expect(deploy({ worker })).resolves.toMatchObject({
      code: 1,
      requests: ['GET subdomain', READ],
      fields: { stage: 'refused-by-account', plan: { accountRead: false } },
    });
  });

  it('writes nothing to an account with no address to serve it at', async () => {
    const run = await deploy({ subdomain: () => failure(404, NO_SUCH_WORKER) });

    expect(run).toMatchObject({
      code: 1,
      requests: ['GET subdomain'],
      fields: { stage: 'refused-by-account' },
    });
  });

  it('asks nothing of the account in a dry run, with credentials or without', async () => {
    for (const loggedOut of [false, true]) {
      await expect(deploy({}, { args: ['--dry-run'], loggedOut })).resolves.toMatchObject({
        code: 0,
        requests: [],
        fields: { stage: 'dry-run', plan: { accountRead: false } },
      });
    }
  });

  describe('that stops before the build', () => {
    it('says what a login is missing for, with the command to run again', async () => {
      const run = await deploy({}, { loggedOut: true });

      expect(run).toMatchObject({ code: 1, requests: [], fields: { stage: 'no-credentials' } });
      expect(printed.join('\n')).toMatch(/upwind deploy \S+ --static-assets/u);
      expect(buildForDeploy).not.toHaveBeenCalled();
    });

    it('names every option and setting a site of files alone has no use for', async () => {
      const run = await deploy(
        {},
        {
          args: ['--message', 'first'],
          config: { crons: [], deploy: { hostnames: ['shop.example'], images: true } },
        },
      );

      expect(run).toMatchObject({
        code: 1,
        requests: [],
        fields: {
          stage: 'refused-before-build',
          problems: [
            expect.stringContaining('--message'),
            expect.stringMatching(/deploy\.hostnames, deploy\.images/u),
          ],
        },
      });
      expect(buildForDeploy).not.toHaveBeenCalled();
    });
  });

  it('says a build failed, and what it exited with', async () => {
    await expect(deploy({}, { exitCode: 3 })).resolves.toMatchObject({
      code: 3,
      requests: [],
      fields: { stage: 'build-failed', problems: [expect.stringContaining('exited with 3')] },
    });
  });

  it('names each thing of a build that files alone cannot serve', async () => {
    const run = await deploy(
      {},
      {
        change: (dir) => {
          const { entrypoints } = staticBundle(dir);
          return {
            entrypoints: [
              ...entrypoints,
              { id: 'ping', kind: 'app-route', pathname: '/api/ping' },
              { id: 'later', kind: 'app-page', pathname: '/later' },
            ],
          };
        },
      },
    );

    expect(run).toMatchObject({
      code: 1,
      requests: [],
      fields: {
        stage: 'refused-locally',
        problems: [
          expect.stringContaining('/api/ping'),
          'no complete static page and client payload found for /later',
        ],
      },
    });
  });

  it('refuses a file it could not serve, before it reaches the account', async () => {
    const run = await deploy(
      {},
      {
        change: (dir) => ({ staticFiles: [fileOf(dir, '/404'), fileOf(dir, '/about')] }),
      },
    );

    expect(run).toMatchObject({ code: 1, requests: [], fields: { stage: 'refused-locally' } });
  });

  describe('that fails on the account', () => {
    it.each([
      ['the files are refused', { worker: ours, session: () => failure(403, 999) }],
      ['the upload is refused', { worker: ours, upload: () => failure(400, 999) }],
      ['Cloudflare is asked too much', { worker: ours, upload: () => failure(429, 999) }],
    ])('says that nothing was published where %s', async (_what, account) => {
      const run = await deploy(account);

      expect(run).toMatchObject({ code: 1, fields: { stage: 'deploying' } });
      expect(run.fields['problems']).toStrictEqual([
        expect.stringContaining(`nothing was published, and ${SITE} is as it was: `),
      ]);
    });

    it.each([
      ['the files are refused', { session: () => failure(403, 999) }],
      ['the upload is refused', { upload: () => failure(400, 999) }],
    ])('says what a first deploy leaves on the account where %s', async (_what, account) => {
      const run = await deploy(account);

      expect(run).toMatchObject({ code: 1, fields: { stage: 'deploying' } });
      expect(run.fields['problems']).toStrictEqual([
        expect.stringMatching(
          /^nothing was published: .*\. my-shop-static is on the account with nothing in it, /u,
        ),
      ]);
    });

    /** Asked for again, the traffic would be taken back from a deploy that went live meanwhile. */
    it.each([
      ['the connection was lost', { upload: refusedConnection }],
      ['Cloudflare failed', { upload: () => failure(502, 999) }],
      ['Cloudflare failed, of a site there was', { worker: ours, upload: () => failure(500, 999) }],
    ])('asks once, and says the site may have the build, where %s', async (_what, account) => {
      const run = await deploy(account);

      expect(run).toMatchObject({ code: 1, fields: { stage: 'unconfirmed' } });
      expect(run.requests.filter((asked) => asked === PUBLISH)).toHaveLength(1);
      expect(run.requests.at(-1)).toBe(PUBLISH);
      expect(run.fields['problems']).toStrictEqual([
        expect.stringContaining(`${SITE} may already have this build`),
      ]);
      expect(run.fields).not.toHaveProperty('url');
    });

    it('says the site is uploaded where only its address was refused', async () => {
      await expect(deploy({ activation: () => failure(403, 999) })).resolves.toMatchObject({
        code: 1,
        fields: {
          stage: 'activation-failed',
          problems: [expect.stringContaining(`${SITE} has this build, and may have no address: `)],
        },
      });
    });
  });
});
