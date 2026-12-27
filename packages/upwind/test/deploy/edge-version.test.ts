import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { AppRuntime } from '@stayingupwind/core/manifest';
import { createId } from '@stayingupwind/core/util';
import { functionBinding } from '@stayingupwind/host/bindings';
import { describe, expect, it } from 'vitest';

import { createCloudflareClient } from '../../src/deploy/cloudflare/client.ts';
import type { AccountScope } from '../../src/deploy/cloudflare/workers.ts';
import {
  deploymentOfTag,
  edgeTag,
  type EdgeVersionInput,
  uploadEdgeVersion,
} from '../../src/deploy/edge-version.ts';
import { deploymentLabel, projectNames } from '../../src/deploy/names.ts';
import { sha256Of } from '../../src/deploy/shipped.ts';
import { type FakeCloudflare, type FakeVersion, fakeCloudflare } from './fake-cloudflare.ts';
import { listingLate } from './late-listing.ts';

const NAMES = projectNames('shop');
const SCRIPT = 'export default {}; // edge';

function scopeOf(fake: FakeCloudflare): AccountScope {
  return {
    client: createCloudflareClient({
      apiToken: 'token',
      fetch: fake.fetch,
      sleep: () => Promise.resolve(),
    }),
    accountId: 'account-1',
  };
}

/** A deployment's Functions: an app Function, a split one, and the middleware. */
function appOf(deploymentId: string): AppRuntime {
  const label = deploymentLabel(deploymentId);
  return {
    deploymentId,
    scriptName: `shop-${label}-app`,
    middlewareScriptName: `shop-${label}-mw`,
    functions: { 'app-2': `shop-${label}-app-2` },
  };
}

function inputOf(
  fake: FakeCloudflare,
  deploymentId: string,
  overrides: Partial<EdgeVersionInput> = {},
): EdgeVersionInput {
  return {
    scope: scopeOf(fake),
    goRoutes: false,
    names: NAMES,
    stores: { edgeState: 'kv-edge', cacheState: 'kv-cache', bucket: NAMES.artifactsBucket },
    script: { role: 'edge', script: SCRIPT, sha256: sha256Of(SCRIPT) },
    pointer: JSON.stringify({ v: 1, deploymentId }),
    app: appOf(deploymentId),
    hostnames: 'shop-edge.example.workers.dev,shop.example.com',
    images: false,
    reach: { enabled: true, previews_enabled: false },
    message: `upwind deploy ${deploymentId}`,
    existing: new Set(fake.scripts.keys()),
    crons: {},
    cronSecret: undefined,
    keepSecrets: false,
    ...overrides,
  };
}

function newest(fake: FakeCloudflare): FakeVersion {
  const version = fake.scripts.get(NAMES.edge)?.versions[0];
  if (version === undefined) {
    throw new Error('the edge has no version');
  }
  return version;
}

function bindingsOf(version: FakeVersion): readonly Record<string, unknown>[] {
  return version.metadata['bindings'] as readonly Record<string, unknown>[];
}

/** The compatibility flags a file writes out for every edge. One with a Go route has one more. */
function edgeFlagsIn(file: string): readonly (string | undefined)[] {
  const source = readFileSync(path.resolve(import.meta.dirname, '../../..', file), 'utf8');
  const [, list = ''] =
    /\[\s*('nodejs_compat',\s*'enable_request_signal',[^\].]*)/u.exec(source) ?? [];
  return [...list.matchAll(/'(\w+)'/gu)].map(([, flag]) => flag);
}

function versionUploads(fake: FakeCloudflare): number {
  return fake.requests.filter(
    (request) => request.method === 'POST' && request.path.endsWith(`/${NAMES.edge}/versions`),
  ).length;
}

describe("the edge's version for a deployment", () => {
  it('forwards the client abort signal to Go deployments', async () => {
    const fake = fakeCloudflare();
    await uploadEdgeVersion({ ...inputOf(fake, createId('dpl')), goRoutes: true });

    expect(newest(fake).metadata).toMatchObject({
      compatibility_flags: [
        'nodejs_compat',
        'enable_request_signal',
        'global_fetch_strictly_public',
        'request_signal_passthrough',
      ],
    });
  });

  // The local stack writes them out for itself, and one it lacks makes a local edge no deployed one.
  it('has the flags the local stack gives its edge', () => {
    const deployed = edgeFlagsIn('upwind/src/deploy/edge-version.ts');

    expect(deployed).toStrictEqual([
      'nodejs_compat',
      'enable_request_signal',
      'global_fetch_strictly_public',
    ]);
    expect(edgeFlagsIn('local/src/stack.ts')).toStrictEqual(deployed);
  });

  it('is uploaded live for a first deployment, the edge made with the reach it is given', async () => {
    const fake = fakeCloudflare();
    const first = createId('dpl');
    const input = inputOf(fake, first);
    const version = await uploadEdgeVersion(input);
    const deployed = fake.scripts.get(NAMES.edge)?.deployments[0];

    expect(version).toStrictEqual({
      versionId: deployed?.versions[0]?.version_id,
      live: true,
    });
    expect(deployed?.versions).toStrictEqual([{ version_id: version.versionId, percentage: 100 }]);
    expect(fake.scripts.get(NAMES.edge)?.subdomain).toStrictEqual({
      enabled: true,
      previews_enabled: false,
    });

    const uploaded = newest(fake);

    expect(uploaded.metadata).toMatchObject({
      compatibility_flags: [
        'nodejs_compat',
        'enable_request_signal',
        'global_fetch_strictly_public',
      ],
      annotations: {
        'workers/tag': edgeTag(first, input.pointer),
        'workers/message': `upwind deploy ${first}`,
      },
    });
    expect(bindingsOf(uploaded)).toStrictEqual([
      { type: 'kv_namespace', name: 'EDGE_STATE', namespace_id: 'kv-edge' },
      { type: 'kv_namespace', name: 'CACHE_STATE', namespace_id: 'kv-cache' },
      { type: 'r2_bucket', name: 'ARTIFACTS', bucket_name: NAMES.artifactsBucket },
      { type: 'plain_text', name: 'POINTER', text: input.pointer },
      { type: 'plain_text', name: 'HOSTNAMES', text: input.hostnames },
      { type: 'service', name: 'CACHE_SIGNALS', service: NAMES.cache, entrypoint: 'CacheSignals' },
      { type: 'version_metadata', name: 'CF_VERSION_METADATA' },
      ...[input.app.scriptName, input.app.middlewareScriptName, input.app.functions?.['app-2']].map(
        (service) => ({ type: 'service', name: functionBinding(service ?? ''), service }),
      ),
    ]);
  });

  it('is waited for where the account does not list a first deployment yet', async () => {
    const fake = fakeCloudflare();
    const late = listingLate(fake, NAMES.edge, 3);
    const clock = { ms: 0 };
    const version = await uploadEdgeVersion(
      inputOf(fake, createId('dpl'), {
        scope: late.scope,
        now: () => clock.ms,
        sleep: (ms) => {
          clock.ms += ms;
          return Promise.resolve();
        },
      }),
    );

    expect(late.asked()).toBe(4);
    expect(version).toStrictEqual({
      versionId: fake.scripts.get(NAMES.edge)?.deployments[0]?.versions[0]?.version_id,
      live: true,
    });
  });

  it('fails, and says so, where the account never lists it', async () => {
    const fake = fakeCloudflare();
    const clock = { ms: 0 };
    const input = inputOf(fake, createId('dpl'), {
      scope: listingLate(fake, NAMES.edge, Infinity).scope,
      now: () => clock.ms,
      sleep: (ms) => {
        clock.ms += ms;
        return Promise.resolve();
      },
    });

    await expect(uploadEdgeVersion(input)).rejects.toThrow(
      'shop-edge was uploaded, and Cloudflare names no version of it live',
    );
    expect(clock.ms).toBe(30_000);
  });

  it('is uploaded with no traffic for every later deployment, and with images where asked', async () => {
    const fake = fakeCloudflare();
    const live = await uploadEdgeVersion(inputOf(fake, createId('dpl')));
    const next = await uploadEdgeVersion(inputOf(fake, createId('dpl'), { images: true }));

    expect(next.live).toBe(false);
    expect(next.versionId).not.toBe(live.versionId);
    expect(versionUploads(fake)).toBe(1);
    expect(fake.scripts.get(NAMES.edge)?.deployments[0]?.versions).toStrictEqual([
      { version_id: live.versionId, percentage: 100 },
    ]);
    expect(bindingsOf(newest(fake))).toContainEqual({ type: 'images', name: 'IMAGES' });
  });

  it("holds the deployment's cron jobs by trigger, and the secret they are sent with", async () => {
    const fake = fakeCloudflare();
    const crons = {
      '0 * * * *': [{ path: '/api/tick', schedule: '0 * * * *' }],
      '0 9 * * 2': [{ path: '/api/weekly', schedule: '0 9 * * 1' }],
    };
    await uploadEdgeVersion(inputOf(fake, createId('dpl'), { crons, cronSecret: 'c'.repeat(32) }));

    expect(bindingsOf(newest(fake)).slice(-2)).toStrictEqual([
      { type: 'plain_text', name: 'CRONS', text: JSON.stringify(crons) },
      { type: 'secret_text', name: 'CRON_SECRET', text: 'c'.repeat(32) },
    ]);
    expect(newest(fake).metadata['keep_bindings']).toBeUndefined();
  });

  it('holds the secret for a deployment with no jobs, for a rollback to keep it from', async () => {
    const fake = fakeCloudflare();
    await uploadEdgeVersion(inputOf(fake, createId('dpl'), { cronSecret: 'c'.repeat(32) }));
    const names = bindingsOf(newest(fake)).map((binding) => binding['name']);

    expect(names).not.toContain('CRONS');
    expect(names).toContain('CRON_SECRET');
  });

  it("holds a table too long for one variable in parts, each within one's size", async () => {
    const fake = fakeCloudflare();
    const crons = Object.fromEntries(
      Array.from({ length: 100 }, (_, index) => {
        const schedule = `${index % 60} ${Math.floor(index / 60)} * * *`;
        return [schedule, [{ path: `/api/${'p'.repeat(500)}/${index}`, schedule }]];
      }),
    );
    await uploadEdgeVersion(inputOf(fake, createId('dpl'), { crons }));
    const parts = bindingsOf(newest(fake)).filter((binding) =>
      String(binding['name']).startsWith('CRONS'),
    );

    expect(parts.length).toBeGreaterThan(10);
    expect(parts.map((binding) => binding['name'])).toStrictEqual(
      parts.map((_, part) => (part === 0 ? 'CRONS' : `CRONS_${part + 1}`)),
    );
    expect(parts.every((binding) => Buffer.byteLength(String(binding['text'])) <= 5000)).toBe(true);

    const joined = parts.flatMap((binding) =>
      Object.entries(JSON.parse(String(binding['text'])) as Record<string, unknown>),
    );

    expect(Object.fromEntries(joined)).toStrictEqual(crons);
  });

  it("keeps the version before's secret for a rollback, which reads none", async () => {
    const fake = fakeCloudflare();
    await uploadEdgeVersion(inputOf(fake, createId('dpl')));
    const crons = { '0 * * * *': [{ path: '/api/tick', schedule: '0 * * * *' }] };
    await uploadEdgeVersion(inputOf(fake, createId('dpl'), { crons, keepSecrets: true }));

    expect(newest(fake).metadata['keep_bindings']).toStrictEqual(['secret_text']);
    expect(bindingsOf(newest(fake)).map((binding) => binding['name'])).not.toContain('CRON_SECRET');
  });

  it('narrows nothing of the reach the live version has, for a later deployment', async () => {
    const fake = fakeCloudflare();
    await uploadEdgeVersion(inputOf(fake, createId('dpl')));
    await uploadEdgeVersion(
      inputOf(fake, createId('dpl'), { reach: { enabled: false, previews_enabled: false } }),
    );

    // Still on workers.dev: the live version is reached there until the new one has the traffic.
    expect(fake.scripts.get(NAMES.edge)?.subdomain).toStrictEqual({
      enabled: true,
      previews_enabled: false,
    });
  });

  it('widens the reach for a later deployment, for its version to be asked there', async () => {
    const fake = fakeCloudflare();
    await uploadEdgeVersion(
      inputOf(fake, createId('dpl'), { reach: { enabled: false, previews_enabled: false } }),
    );

    expect(fake.scripts.get(NAMES.edge)?.subdomain.enabled).toBe(false);

    await uploadEdgeVersion(inputOf(fake, createId('dpl')));

    expect(fake.scripts.get(NAMES.edge)?.subdomain).toStrictEqual({
      enabled: true,
      previews_enabled: false,
    });
  });
});

describe("an edge version's tag", () => {
  it('names the deployment, and the pointer by its digest', () => {
    const deploymentId = createId('dpl');
    const tag = edgeTag(deploymentId, '{"v":1}');

    expect(tag).toMatch(/^dpl_\w+:[\da-f]{12}$/u);
    expect(tag.startsWith(`${deploymentId}:`)).toBe(true);
    expect(edgeTag(deploymentId, '{"v":2}')).not.toBe(tag);
    expect(deploymentOfTag(tag)).toBe(deploymentId);
    expect(deploymentOfTag('upwind:infra:0123456789abcdef')).toBeUndefined();
    expect(deploymentOfTag(undefined)).toBeUndefined();
  });
});
