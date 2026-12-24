import path from 'node:path';

import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { parseDeployRequest } from '../../src/deploy/args.ts';
import { buildForDeploy } from '../../src/deploy/build.ts';
import { runDeploy } from '../../src/deploy/command.ts';
import { ownVersion } from '../../src/manifest.ts';
import * as output from '../../src/output.ts';
import { projectDir, writeBundle } from './bundle.ts';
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
const refusedConnection = (): Response => {
  throw new TypeError('fetch failed');
};

/** What the account answers each step with; what a test does not name goes well. */
interface Account {
  readonly subdomain?: () => Response;
  readonly settings?: () => Response;
  readonly session?: () => Response;
  readonly upload?: () => Response;
  readonly activation?: () => Response;
}

interface Run {
  readonly code: number;
  /** What was asked of the account, each as its method and the last of its path. */
  readonly requests: readonly string[];
  readonly fields: Readonly<Record<string, unknown>>;
}

/** What the account answers a request with; a deploy asks for nothing else. */
function answerOf(account: Account, asked: string): Response {
  switch (asked) {
    case 'GET subdomain': {
      return account.subdomain?.() ?? ok({ subdomain: 'team' });
    }
    case 'GET script-settings': {
      return account.settings?.() ?? failure(404, NO_SUCH_WORKER);
    }
    case 'POST assets-upload-session': {
      return account.session?.() ?? ok({ jwt: 'done', buckets: [] });
    }
    case `PUT ${SITE}`: {
      return account.upload?.() ?? ok({});
    }
    case 'POST subdomain': {
      return account.activation?.() ?? ok({});
    }
    default: {
      throw new Error(`the deploy asked for ${asked}`);
    }
  }
}

/** A deploy of the site, against the account. */
async function deploy(
  account: Account = {},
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
        const asked = `${request.method} ${path.posix.basename(new URL(request.url).pathname)}`;
        requests.push(asked);
        return answerOf(account, asked);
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
      requests: [
        'GET subdomain',
        'GET script-settings',
        'POST assets-upload-session',
        `PUT ${SITE}`,
        'POST subdomain',
      ],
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

  it('replaces the site a deploy made before', async () => {
    await expect(deploy({ settings: () => ok({ tags: [TAG] }) })).resolves.toMatchObject({
      code: 0,
    });
  });

  it.each([
    ['no error code', () => Response.json({ success: false, errors: [] }, { status: 404 })],
    ['another 404', () => failure(404, 999)],
    ['a refusal', () => failure(403, NO_SUCH_WORKER)],
    ['another Worker', () => ok({ tags: ['other'] })],
    ['tags as text', () => ok({ tags: TAG })],
    ['a list that is not all tags', () => ok({ tags: [TAG, null] })],
    ['an empty tag', () => ok({ tags: [TAG, ''] })],
    ['no tags', () => ok({})],
  ])('writes nothing where the name may be somebody else’s: %s', async (_what, settings) => {
    await expect(deploy({ settings })).resolves.toMatchObject({
      code: 1,
      requests: ['GET subdomain', 'GET script-settings'],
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
      ['the files are refused', { session: () => failure(403, 999) }],
      ['the upload is refused', { upload: () => failure(400, 999) }],
    ])('says that nothing was published where %s', async (_what, account) => {
      const run = await deploy(account);

      expect(run).toMatchObject({ code: 1, fields: { stage: 'deploying' } });
      expect(run.fields['problems']).toStrictEqual([
        expect.stringContaining(`nothing was published, and ${SITE} is as it was: `),
      ]);
    });

    it.each([
      ['the connection was lost', refusedConnection],
      ['Cloudflare failed', () => failure(502, 999)],
    ])('says the site may be live where %s after the upload was sent', async (_what, upload) => {
      const run = await deploy({ upload });

      expect(run).toMatchObject({ code: 1, fields: { stage: 'unconfirmed' } });
      expect(run.requests.filter((asked) => asked.startsWith('PUT'))).toHaveLength(1);
      expect(run.fields['problems']).toStrictEqual([
        expect.stringContaining(`${SITE} may already be live as this build`),
      ]);
      expect(run.fields).not.toHaveProperty('url');
    });

    it('says the site is uploaded where only its address was refused', async () => {
      await expect(deploy({ activation: () => failure(403, 999) })).resolves.toMatchObject({
        code: 1,
        fields: {
          stage: 'activation-failed',
          problems: [expect.stringContaining(`${SITE} was uploaded and may already be live`)],
        },
      });
    });
  });
});
