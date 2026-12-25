import { createId } from '@stayingupwind/core/util';
import { describe, expect, it } from 'vitest';

import { createCloudflareClient } from '../../src/deploy/cloudflare/client.ts';
import type { AccountScope } from '../../src/deploy/cloudflare/workers.ts';
import { edgeTag } from '../../src/deploy/edge-version.ts';
import { foreignWorkers } from '../../src/deploy/foreign-workers.ts';
import { infraTag } from '../../src/deploy/uploads.ts';
import { scriptOf } from './edge-history.ts';
import { type FakeCloudflare, fakeCloudflare } from './fake-cloudflare.ts';

const NAME = 'shop-worker';
const DEPLOYMENT = createId('dpl');

function scopeOf(fake: FakeCloudflare): AccountScope {
  return {
    client: createCloudflareClient({ apiToken: 'token', fetch: fake.fetch }),
    accountId: 'account-1',
  };
}

/** A Worker with these versions, by what each is annotated with, the oldest first. */
function worker(
  fake: FakeCloudflare,
  versions: readonly Readonly<Record<string, string>>[],
  name = NAME,
): void {
  const script = scriptOf(name);
  for (const [index, annotations] of versions.entries()) {
    script.versions.unshift({
      id: `version-${String(index + 1)}`,
      number: index + 1,
      metadata: {},
      modules: ['index.mjs'],
      annotations,
    });
  }
  fake.scripts.set(name, script);
}

describe('telling the Workers a deploy made from others under its names', () => {
  it.each([
    ['an edge', { 'workers/tag': edgeTag(DEPLOYMENT, '{}') }],
    ['a Function', { 'workers/tag': DEPLOYMENT }],
    ['a prefetch Worker', { 'workers/tag': infraTag('a script', {}) }],
    ['a cache', { 'workers/tag': `${infraTag('a script', {})}:key-0123456789ab` }],
    ['an agent', { 'workers/tag': 'upwind:agent:q3J2x9Zk1pA' }],
    // As upwind 0.5.0 and 0.6.0 uploaded one.
    ['an agent of before 0.7.0', { 'workers/message': 'upwind deploy (deploy)' }],
    ['a destroying agent of before 0.7.0', { 'workers/message': 'upwind deploy (destroy)' }],
  ])('knows %s by its upload', async (_, annotations) => {
    const fake = fakeCloudflare();
    worker(fake, [annotations]);

    await expect(foreignWorkers(scopeOf(fake), [NAME])).resolves.toStrictEqual([]);
  });

  it('knows one by an older version, where a secret or a setting has made newer ones', async () => {
    const fake = fakeCloudflare();
    worker(fake, [
      { 'workers/tag': infraTag('a script', {}) },
      { 'workers/triggered_by': 'secret' },
      { 'workers/message': 'changed by hand' },
    ]);

    await expect(foreignWorkers(scopeOf(fake), [NAME])).resolves.toStrictEqual([]);
  });

  it('knows one by a version older than those a deployment can choose among', async () => {
    const fake = fakeCloudflare();
    worker(fake, [
      { 'workers/tag': infraTag('a script', {}) },
      ...Array.from({ length: 100 }, () => ({ 'workers/triggered_by': 'secret' })),
    ]);

    await expect(foreignWorkers(scopeOf(fake), [NAME])).resolves.toStrictEqual([]);
  });

  it.each([
    ['nothing', {}],
    ['a tag of its own', { 'workers/tag': 'v1.2.0', 'workers/message': 'upwind deploy' }],
    ['a tag that only holds the word', { 'workers/tag': 'my-upwind:infra' }],
  ])("takes one whose versions carry %s for somebody else's", async (_, annotations) => {
    const fake = fakeCloudflare();
    worker(fake, [annotations, {}]);

    await expect(foreignWorkers(scopeOf(fake), [NAME])).resolves.toStrictEqual([NAME]);
  });

  it('takes up one nothing was uploaded to, as a run stopped before its first upload leaves it', async () => {
    const fake = fakeCloudflare();
    worker(fake, []);

    await expect(foreignWorkers(scopeOf(fake), [NAME])).resolves.toStrictEqual([]);
  });

  it('leaves one that was deployed and lists no version', async () => {
    const fake = fakeCloudflare();
    const script = scriptOf(NAME);
    script.deployments.push({
      id: 'deployment-1',
      versions: [{ version_id: 'version-1', percentage: 100 }],
    });
    fake.scripts.set(NAME, script);

    await expect(foreignWorkers(scopeOf(fake), [NAME])).resolves.toStrictEqual([NAME]);
  });

  it('finds nothing to keep in one deleted since the account was listed', async () => {
    const scope = scopeOf(fakeCloudflare());

    await expect(foreignWorkers(scope, [NAME])).resolves.toStrictEqual([]);
  });

  it('names those of many, in the order they were given', async () => {
    const fake = fakeCloudflare();
    const scope = scopeOf(fake);
    const names = Array.from({ length: 11 }, (_, index) => `worker-${String(index)}`);
    for (const [index, name] of names.entries()) {
      worker(fake, [index % 5 === 0 ? {} : { 'workers/tag': DEPLOYMENT }], name);
    }

    await expect(foreignWorkers(scope, names)).resolves.toStrictEqual([
      'worker-0',
      'worker-5',
      'worker-10',
    ]);
  });
});
