import { afterEach, describe, expect, it } from 'vitest';

import { READINESS_PATH } from '../../../src/deploy/workers/protocol.ts';
import { type RunningStack, runStack } from './stack.ts';

const MANIFEST_ID = 'a'.repeat(64);
const DEPLOYMENT_ID = 'dpl_4Fixture2Minima1AppXy';

describe("the edge's entry", () => {
  let stack: RunningStack | undefined;

  afterEach(async () => {
    await stack?.dispose();
    stack = undefined;
  });

  it('says which deployment it serves, which version it is, and whether its manifest is in place', async () => {
    stack = await runStack({
      pointer: JSON.stringify({ manifestId: MANIFEST_ID, app: { deploymentId: DEPLOYMENT_ID } }),
      versionId: 'version-7',
    });
    const edge = await stack.url('edge');
    const before = await fetch(new URL(READINESS_PATH, edge));

    expect(before.headers.get('cache-control')).toBe('no-store');
    await expect(before.json()).resolves.toStrictEqual({
      deploymentId: DEPLOYMENT_ID,
      manifestId: MANIFEST_ID,
      versionId: 'version-7',
      manifest: { kv: false, r2: false },
    });

    await (
      await stack.mf.getKVNamespace('EDGE_STATE', 'edge')
    ).put(`manifest:${MANIFEST_ID}`, '{}');
    await (
      await stack.mf.getR2Bucket('ARTIFACTS', 'edge')
    ).put(`manifests/${MANIFEST_ID}.json`, '{}');
    const after = await fetch(new URL(READINESS_PATH, edge));

    await expect(after.json()).resolves.toMatchObject({ manifest: { kv: true, r2: true } });
  });

  it('answers a GET and a HEAD there, and refuses any other method', async () => {
    stack = await runStack({
      pointer: JSON.stringify({ manifestId: MANIFEST_ID, app: { deploymentId: DEPLOYMENT_ID } }),
    });
    const ready = new URL(READINESS_PATH, await stack.url('edge'));
    const asked = await fetch(ready);
    const head = await fetch(ready, { method: 'HEAD' });

    expect(head.status).toBe(200);
    expect(head.headers.get('content-type')).toBe(asked.headers.get('content-type'));
    expect(head.headers.get('cache-control')).toBe('no-store');
    await expect(asked.json()).resolves.toMatchObject({ deploymentId: DEPLOYMENT_ID });

    const refused = await Promise.all(
      ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].map(async (method) => {
        const { status, headers } = await fetch(ready, { method });
        return [method, status, headers.get('allow'), headers.get('cache-control')];
      }),
    );

    expect(refused).toStrictEqual([
      ['POST', 405, 'GET, HEAD', 'no-store'],
      ['PUT', 405, 'GET, HEAD', 'no-store'],
      ['PATCH', 405, 'GET, HEAD', 'no-store'],
      ['DELETE', 405, 'GET, HEAD', 'no-store'],
      ['OPTIONS', 405, 'GET, HEAD', 'no-store'],
    ]);
  });

  it('reads the stores there for a GET alone', async () => {
    stack = await runStack({
      pointer: JSON.stringify({ manifestId: MANIFEST_ID, app: { deploymentId: DEPLOYMENT_ID } }),
      edgeStores: false,
    });
    const ready = new URL(READINESS_PATH, await stack.url('edge'));
    const statuses = await Promise.all(
      ['GET', 'HEAD', 'POST'].map(async (method) => {
        const response = await fetch(ready, { method });
        await response.body?.cancel();
        return response.status;
      }),
    );

    expect(statuses).toStrictEqual([500, 200, 405]);
  });

  it('leaves every other request to the standalone edge', async () => {
    stack = await runStack();
    const edge = await stack.url('edge');
    const ready = await fetch(new URL(READINESS_PATH, edge));

    await expect(ready.json()).resolves.toStrictEqual({
      versionId: 'version-1',
      manifest: { kv: false, r2: false },
    });

    const page = await fetch(new URL(`/?next=${READINESS_PATH}`, edge));

    // No pointer: the standalone edge's own answer, which a path that merely mentions it gets too.
    expect(page.status).toBe(404);

    await page.body?.cancel();
  });

  it('fires the jobs of the trigger it is invoked on, and asks Cloudflare to try none again', async () => {
    stack = await runStack({
      edgeText: {
        HOSTNAMES: 'shop.example.com',
        CRONS: JSON.stringify({ '0 * * * *': [{ path: '/api/tick', schedule: '0 * * * *' }] }),
      },
    });
    const worker = await stack.mf.getWorker('edge');

    // No pointer: the job is the standalone edge's to answer, and is answered 404, which is what
    // Cloudflare is to record of it.
    await expect(worker.scheduled({ cron: '0 * * * *' })).resolves.toStrictEqual({
      outcome: 'exception',
      noRetry: true,
    });
    await expect(worker.scheduled({ cron: '*/5 * * * *' })).resolves.toStrictEqual({
      outcome: 'ok',
      noRetry: true,
    });
  });
});
