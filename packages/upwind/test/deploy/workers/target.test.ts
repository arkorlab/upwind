import { readFileSync } from 'node:fs';
import path from 'node:path';

import { publishDeployment, stageDeployment } from '@stayingupwind/deploy/deploy';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { recoveryScriptCspSource } from '@stayingupwind/host/splice';
import { blobObjectKey } from '@stayingupwind/host/storage';
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import { agentClient } from '../../../src/deploy/agent-client.ts';
import { appRuntimeOf } from '../../../src/deploy/names.ts';
import { BUNDLE_PATH } from '../../../src/deploy/preflight.ts';
import { remoteTarget, uploadBuildBlobs } from '../../../src/deploy/target.ts';
import { AGENT_SEEDS } from '../../../src/deploy/workers/protocol.ts';
import { bundleOf, deployableFunction, moduleOf, projectDir, writeBundle } from '../bundle.ts';
import { AGENT_KEY, agentOf, type RunningStack, runStack } from './stack.ts';

describe('staging and publishing through the deploy agent', () => {
  let stack: RunningStack;

  beforeAll(async () => {
    stack = await runStack();
  }, 60_000);

  afterAll(async () => {
    await stack.dispose();
  });

  it('uploads what the bucket lacks, seeds the scope, and publishes the manifest', async () => {
    const dir = projectDir();
    const robots = moduleOf(dir, 'robots.txt', 'text', 'User-agent: *\n');
    const bundle = bundleOf(deployableFunction(dir), {
      staticFiles: [
        {
          pathname: '/robots.txt',
          blob: { ...robots.blob, contentType: 'text/plain; charset=utf-8' },
          immutable: false,
        },
      ],
    });
    writeBundle(dir, bundle);
    const bundleFile = path.join(dir, BUNDLE_PATH);
    const bundleDir = path.dirname(bundleFile);
    const agent = await agentOf(stack, { [AGENT_SEEDS]: bundle.deploymentId });

    await expect(uploadBuildBlobs(agent, bundleDir, bundle)).resolves.toStrictEqual({
      uploaded: 1,
      held: 0,
    });
    await expect(uploadBuildBlobs(agent, bundleDir, bundle)).resolves.toStrictEqual({
      uploaded: 0,
      held: 1,
    });

    const target = remoteTarget(agent, bundleDir);
    const staged = await stageDeployment(target, {
      bundle,
      json: readFileSync(bundleFile, 'utf8'),
      projectId: 'shop',
      runId: 'run_test',
      originHost: 'shop.example.com',
      environment: 'production',
      owner: 'account-1',
      app: appRuntimeOf('shop', bundle),
      recoverySource: await recoveryScriptCspSource(),
      now: () => Date.now(),
    });

    expect(staged.token).toMatch(/^v1\./u);

    const pointer = await publishDeployment(target, staged, {
      policy: DEFAULT_DELIVERY_POLICY,
      now: () => Date.now(),
    });

    expect(pointer.manifestId).toBe(staged.manifestId);
    await expect(target.edgeState.get(`manifest:${staged.manifestId}`)).resolves.toBeDefined();
    await expect(target.bucket.get(`manifests/${staged.manifestId}.json`)).resolves.toBeDefined();
  });

  it('sends nothing, and stops, where the agent does not say which blobs are missing', async () => {
    const dir = projectDir();
    const robots = moduleOf(dir, 'robots.txt', 'text', 'User-agent: *\n');
    const bundle = bundleOf(deployableFunction(dir), {
      staticFiles: [{ pathname: '/robots.txt', blob: robots.blob, immutable: false }],
    });
    const sent: string[] = [];
    // An agent of another version, which answers the query with something other than the list.
    const agent = agentClient({
      url: new URL('https://agent.example/'),
      key: AGENT_KEY,
      fetch: (input, init) => {
        const url = input instanceof Request ? input.url : input;
        sent.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
        return Promise.resolve(Response.json({}));
      },
    });
    const bundleDir = path.dirname(path.join(dir, BUNDLE_PATH));

    await expect(uploadBuildBlobs(agent, bundleDir, bundle)).rejects.toThrow(
      'did not say which blobs the bucket lacks',
    );
    expect(sent).toStrictEqual(['POST /v1/blobs/missing']);
  });

  it('says how far it is for as long as sending the files takes', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const said = vi.spyOn(console, 'log').mockImplementation(() => {
      // Read below.
    });
    onTestFinished(() => {
      vi.useRealTimers();
      said.mockRestore();
    });
    const dir = projectDir();
    const bundle = bundleOf(deployableFunction(dir), {
      staticFiles: ['a', 'b'].map((name) => {
        const { blob } = moduleOf(dir, `${name}.txt`, 'text', name.repeat(400_000));
        return { pathname: `/${name}.txt`, blob, immutable: false };
      }),
    });
    const last = Promise.withResolvers<Response>();
    // What the agent answers in turn: that it lacks both, that it has the first, and later the second.
    const answers = [
      Response.json({ missing: bundle.staticFiles.map(({ blob }) => blobObjectKey(blob.sha256)) }),
      new Response(null, { status: 204 }),
      last.promise,
    ];
    const agent = agentClient({
      url: new URL('https://agent.example/'),
      key: AGENT_KEY,
      fetch: () => Promise.resolve(answers.shift() ?? Response.error()),
    });

    const uploaded = uploadBuildBlobs(agent, path.dirname(path.join(dir, BUNDLE_PATH)), bundle);
    await vi.waitFor(() => {
      vi.advanceTimersByTime(30_000);

      expect(said).toHaveBeenLastCalledWith('upwind: sent 1 of 2 files, 0.4 of 0.8 MB');
    });
    last.resolve(new Response(null, { status: 204 }));

    await expect(uploaded).resolves.toStrictEqual({ uploaded: 2, held: 0 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops a run whose key another run has replaced', async () => {
    const agent = agentClient({ url: await stack.url('agent'), key: 'x'.repeat(48) });

    await expect(remoteTarget(agent, '/nowhere').edgeState.get('manifest:x')).rejects.toThrow(
      /another deploy of the project has started/u,
    );
  });
});
