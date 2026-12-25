import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import { blobObjectKey, bundleObjectKey } from '@stayingupwind/host/storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runDeploy } from '../../src/deploy/command.ts';
import { projectNames } from '../../src/deploy/names.ts';
import {
  buildWith,
  deployableProject,
  deployOptions,
  type LiveAccount,
  liveAccount,
  servedBy,
  servedManifest,
  sorted,
} from './live-account.ts';

/**
 * The live deployment's files served beside the next one's, for its pages still open in a browser,
 * on an account that answers as Cloudflare's does (`live-account.ts`) — and a deploy that goes on
 * where they cannot be. The same of a rollback is `rollback-flow.test.ts`'s.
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

describe('a deploy beside the live deployment', () => {
  const held: { account?: LiveAccount; warnings: string[]; errors: string[] } = {
    warnings: [],
    errors: [],
  };
  const account = (): LiveAccount => {
    if (held.account === undefined) {
      throw new Error('no account yet');
    }
    return held.account;
  };

  beforeEach(async () => {
    held.account = await liveAccount(PROJECT);
    held.warnings = [];
    held.errors = [];
    vi.spyOn(console, 'log').mockImplementation(() => {
      // A run says what it does; the tests read the account instead.
    });
    vi.spyOn(console, 'warn').mockImplementation((text: string) => {
      held.warnings.push(text);
    });
    vi.spyOn(console, 'error').mockImplementation((text: string) => {
      held.errors.push(text);
    });
  }, 60_000);

  afterEach(async () => {
    vi.restoreAllMocks();
    await held.account?.dispose();
  });

  /** A build with a script of that name, deployed; and its deployment, which is live. */
  async function deployed(dir: string, chunk: string): Promise<DeploymentBundle> {
    const build = buildWith(dir, chunk);

    await expect(runDeploy(deployOptions(dir), account().credentials, account().io)).resolves.toBe(
      0,
    );
    expect(held.errors).toStrictEqual([]);
    expect(servedBy(account(), NAMES.edge)).toBe(build.deploymentId);

    return build;
  }

  const bucket = () => account().stack.mf.getR2Bucket('ARTIFACTS', 'agent');

  /** The files the edge serves, by their pathnames. */
  async function servedFiles(): Promise<string[]> {
    const manifest = await servedManifest(account(), NAMES.edge);
    return sorted(Object.keys(manifest.staticFiles ?? {}));
  }

  it('serves its files beside its own, and says nothing', async () => {
    const dir = await deployableProject(PROJECT);
    await deployed(dir, 'one');
    await deployed(dir, 'two');

    await expect(servedFiles()).resolves.toStrictEqual([
      '/_next/static/chunks/one.js',
      '/_next/static/chunks/two.js',
    ]);
    expect(held.warnings).toStrictEqual([]);
  });

  it.each([
    {
      kept: 'of a version it does not read',
      spoilt: (bundle: DeploymentBundle) => JSON.stringify({ ...bundle, v: 999 }),
      why: 'its kept bundle, of version 999, is not one this version of upwind reads',
    },
    {
      kept: 'no bundle at all',
      spoilt: () => '"a note"',
      why: 'its kept bundle is not one this version of upwind reads',
    },
    { kept: 'not JSON', spoilt: () => '{ "not": json', why: 'its kept bundle is not JSON' },
  ])('goes on without them where its kept bundle is $kept', async ({ spoilt, why }) => {
    const dir = await deployableProject(PROJECT);
    const first = await deployed(dir, 'one');
    const key = bundleObjectKey(PROJECT, first.deploymentId);
    await (await bucket()).put(key, spoilt(first));

    const second = await deployed(dir, 'two');

    expect(held.warnings).toStrictEqual([
      `upwind: warning: the files of ${first.deploymentId}, the live deployment, are not carried over (${why}: ${NAMES.artifactsBucket}/${key}); its pages still open may lose them`,
    ]);
    await expect(servedFiles()).resolves.toStrictEqual(['/_next/static/chunks/two.js']);

    // Kept by this version, the next deploy reads it.
    held.warnings = [];
    const third = await deployed(dir, 'three');

    expect(held.warnings).toStrictEqual([]);
    expect(third.deploymentId).not.toBe(second.deploymentId);
    await expect(servedFiles()).resolves.toStrictEqual([
      '/_next/static/chunks/three.js',
      '/_next/static/chunks/two.js',
    ]);
  });

  it('goes on without them where the bucket keeps no bundle of it', async () => {
    const dir = await deployableProject(PROJECT);
    const first = await deployed(dir, 'one');
    await (await bucket()).delete(bundleObjectKey(PROJECT, first.deploymentId));

    await deployed(dir, 'two');

    expect(held.warnings).toStrictEqual([
      `upwind: warning: the files of ${first.deploymentId}, the live deployment, are not carried over (${NAMES.artifactsBucket} keeps no bundle of it); its pages still open may lose them`,
    ]);
    await expect(servedFiles()).resolves.toStrictEqual(['/_next/static/chunks/two.js']);
  });

  /** The blob of a build's own script deleted from the bucket; its digest. */
  async function loseScript(build: DeploymentBundle): Promise<string> {
    const sha256 = String(build.staticFiles[0]?.blob.sha256);
    await (await bucket()).delete(blobObjectKey(sha256));
    return sha256;
  }

  it('leaves out a file of it the bucket no longer holds', async () => {
    const dir = await deployableProject(PROJECT);
    const first = await deployed(dir, 'one');
    const lost = await loseScript(first);

    await deployed(dir, 'two');

    expect(held.warnings).toStrictEqual([
      `upwind: warning: ${NAMES.artifactsBucket} no longer holds 1 of the files of ${first.deploymentId}, the live deployment (blob ${lost}): the rest are carried over, and its pages still open may lose those`,
    ]);
    await expect(servedFiles()).resolves.toStrictEqual(['/_next/static/chunks/two.js']);
  });

  it('asks after its files once its own are up, which a file of both is among', async () => {
    const dir = await deployableProject(PROJECT);
    await loseScript(await deployed(dir, 'one'));

    await deployed(dir, 'one');

    expect(held.warnings).toStrictEqual([]);
    await expect(servedFiles()).resolves.toStrictEqual(['/_next/static/chunks/one.js']);
  });
});
