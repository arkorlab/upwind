import { createId } from '@stayingupwind/core/util';
import type { RetireScopeInput } from '@stayingupwind/host/cache';
import { describe, expect, it } from 'vitest';

import { createCloudflareClient } from '../../src/deploy/cloudflare/client.ts';
import { functionScriptName } from '../../src/deploy/names.ts';
import { lettable, retainDeployments } from '../../src/deploy/retention.ts';
import {
  fakeEdge,
  LONG_AGO,
  NAMES,
  ofALaterRelease,
  scriptOf,
  uploadVersion,
} from './edge-history.ts';
import { fakeCloudflare } from './fake-cloudflare.ts';

/** When retention runs, in the tests: a day after `LONG_AGO`. */
const NOW = Date.parse('2026-01-02T00:00:00.000Z');
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

function retiring(): {
  readonly retired: string[];
  readonly cache: { retireScope(input: RetireScopeInput): Promise<{ kind: 'retired' }> };
} {
  const retired: string[] = [];
  return {
    retired,
    cache: {
      retireScope: (input) => {
        retired.push(input.scopeId);
        return Promise.resolve({ kind: 'retired' });
      },
    },
  };
}

function scopeOf(fake: ReturnType<typeof fakeCloudflare>) {
  return {
    // Retries that wait no time: a failure a test asks for is asked again at once.
    client: createCloudflareClient({
      apiToken: 'token',
      fetch: fake.fetch,
      sleep: () => Promise.resolve(),
    }),
    accountId: 'account-1',
  };
}

/** A run that named every deployment there to the agent, which may retire any. */
const EVERY = { has: () => true };

/** How many times the client asks before it gives a failure up. */
const CLIENT_ATTEMPTS = 5;

describe('keeping deployments to roll back to', () => {
  it('keeps the live one and the newest few, and deletes the Functions of the rest', async () => {
    const fake = fakeCloudflare();
    const edge = fakeEdge(fake);
    const deployed = Array.from({ length: 6 }, () => edge.deploy());
    const live = edge.deploy();
    edge.serve([{ versionId: live.versionId, percentage: 100 }]);
    const { retired, cache } = retiring();

    const retention = await retainDeployments({
      scope: scopeOf(fake),
      names: NAMES,
      keep: 2,
      deploymentId: live.deploymentId,
      cache,
      lettable: EVERY,
      now: () => NOW,
    });

    const [first, second, third, fourth, fifth, sixth] = deployed;

    expect(retention.kept).toStrictEqual([
      live.deploymentId,
      sixth?.deploymentId,
      fifth?.deploymentId,
    ]);

    const doomed = [fourth, third, second, first].map((record) => record?.deploymentId);

    expect(retention.deleted).toStrictEqual(doomed);
    expect(retired).toStrictEqual(doomed);

    for (const record of [...deployed, live]) {
      expect(fake.scripts.has(record.scriptName)).toBe(
        retention.kept.includes(record.deploymentId),
      );
    }

    expect(retention.orphans).toStrictEqual([]);
  });

  it('keeps the deployment live before over a newer one that never was', async () => {
    const fake = fakeCloudflare();
    const edge = fakeEdge(fake);
    const before = edge.deploy();
    edge.serve([{ versionId: before.versionId, percentage: 100 }]);
    // Deployed, and failing its checks: never given any of the traffic.
    const failed = edge.deploy();
    const live = edge.deploy();
    edge.serve([{ versionId: live.versionId, percentage: 100 }]);
    const { cache } = retiring();

    const retention = await retainDeployments({
      scope: scopeOf(fake),
      names: NAMES,
      keep: 1,
      deploymentId: live.deploymentId,
      cache,
      lettable: EVERY,
      now: () => NOW,
    });

    // What a rollback would go back to is what is kept.
    expect(retention.kept).toStrictEqual([live.deploymentId, before.deploymentId]);
    expect(retention.deleted).toStrictEqual([failed.deploymentId]);
  });

  it('keeps those that served over those that failed, however many deployments came since', async () => {
    const fake = fakeCloudflare();
    const edge = fakeEdge(fake);
    const run = (passes: boolean): string => {
      const deployed = edge.deploy();
      edge.check(deployed, passes);
      return deployed.deploymentId;
    };
    // Each run is two deployments of the edge: the last ten say nothing of the first five here.
    const served = Array.from({ length: 5 }, () => run(true));
    const failed = Array.from({ length: 4 }, () => run(false));
    const live = run(true);
    const { cache } = retiring();

    const retention = await retainDeployments({
      scope: scopeOf(fake),
      names: NAMES,
      keep: 5,
      deploymentId: live,
      cache,
      lettable: EVERY,
      now: () => NOW,
    });

    expect(retention.kept).toStrictEqual([live, ...served.toReversed()]);
    expect(retention.deleted).toStrictEqual(failed.toReversed());
  });

  it('counts no deployment it could not roll back to among those it keeps', async () => {
    const fake = fakeCloudflare();
    const edge = fakeEdge(fake);
    const older = edge.deploy();
    const broken = edge.deploy();
    const live = edge.deploy();
    edge.serve([{ versionId: live.versionId, percentage: 100 }]);
    // Half deleted, by a run that stopped: nothing to roll back to.
    fake.scripts.delete(broken.scriptName);
    fake.scripts.set(
      functionScriptName(NAMES.project, broken.deploymentId, 'mw'),
      scriptOf(
        functionScriptName(NAMES.project, broken.deploymentId, 'mw'),
        '2026-01-01T00:00:00.000Z',
      ),
    );
    const { cache } = retiring();

    const retention = await retainDeployments({
      scope: scopeOf(fake),
      names: NAMES,
      keep: 1,
      deploymentId: live.deploymentId,
      cache,
      lettable: EVERY,
      now: () => NOW,
    });

    expect(retention.kept).toStrictEqual([live.deploymentId, older.deploymentId]);
    expect(retention.deleted).toStrictEqual([broken.deploymentId]);
  });

  it('leaves a deployment whose pointer it cannot read as it is, beside those it keeps', async () => {
    const fake = fakeCloudflare();
    const edge = fakeEdge(fake);
    const oldest = edge.deploy();
    const older = edge.deploy();
    const newer = [edge.deploy(), edge.deploy()];
    for (const { versionId } of newer) {
      ofALaterRelease(edge.script.versions.find((version) => version.id === versionId));
    }
    const live = edge.deploy();
    edge.serve([{ versionId: live.versionId, percentage: 100 }]);
    const { retired, cache } = retiring();

    const retention = await retainDeployments({
      scope: scopeOf(fake),
      names: NAMES,
      keep: 1,
      deploymentId: live.deploymentId,
      cache,
      lettable: EVERY,
      now: () => NOW,
    });

    expect(retention).toStrictEqual({
      kept: [live.deploymentId, older.deploymentId],
      deleted: [oldest.deploymentId],
      left: [],
      unread: newer.map((record) => record.deploymentId).toReversed(),
      orphans: [],
    });
    expect(retired).toStrictEqual([oldest.deploymentId]);

    for (const { scriptName } of newer) {
      expect(fake.scripts.has(scriptName)).toBe(true);
    }
  });

  it('deletes Functions no edge version names once they are an hour old', async () => {
    const fake = fakeCloudflare();
    const edge = fakeEdge(fake);
    const live = edge.deploy();
    edge.serve([{ versionId: live.versionId, percentage: 100 }]);
    const stopped = createId('dpl');
    const running = createId('dpl');
    const stoppedScript = functionScriptName(NAMES.project, stopped, 'app');
    const runningScript = functionScriptName(NAMES.project, running, 'app');
    fake.scripts.set(
      stoppedScript,
      scriptOf(stoppedScript, new Date(NOW - 2 * HOUR_MS).toISOString()),
    );
    fake.scripts.set(
      runningScript,
      scriptOf(runningScript, new Date(NOW - 10 * MINUTE_MS).toISOString()),
    );
    const { retired, cache } = retiring();

    const retention = await retainDeployments({
      scope: scopeOf(fake),
      names: NAMES,
      keep: 5,
      deploymentId: live.deploymentId,
      cache,
      lettable: EVERY,
      now: () => NOW,
    });

    expect(retention.orphans).toStrictEqual([stoppedScript]);
    expect(retired).toStrictEqual([stopped]);
    expect(fake.scripts.has(stoppedScript)).toBe(false);
    expect(fake.scripts.has(runningScript)).toBe(true);
  });

  it('leaves a Worker named as a Function that no deploy uploaded', async () => {
    const fake = fakeCloudflare();
    const edge = fakeEdge(fake);
    const live = edge.deploy();
    edge.serve([{ versionId: live.versionId, percentage: 100 }]);
    const stopped = createId('dpl');
    const uploaded = functionScriptName(NAMES.project, stopped, 'app');
    const theirs = functionScriptName(NAMES.project, stopped, 'mw');
    uploadVersion(fake, uploaded, { tag: stopped, createdOn: LONG_AGO });
    uploadVersion(fake, theirs, { tag: 'v1', createdOn: LONG_AGO });
    for (const name of [uploaded, theirs]) {
      const script = fake.scripts.get(name);
      if (script !== undefined) {
        script.createdOn = LONG_AGO;
      }
    }

    const retention = await retainDeployments({
      scope: scopeOf(fake),
      names: NAMES,
      keep: 5,
      deploymentId: live.deploymentId,
      cache: retiring().cache,
      lettable: EVERY,
      now: () => NOW,
    });

    expect(retention.orphans).toStrictEqual([uploaded]);
    expect(fake.scripts.has(uploaded)).toBe(false);
    expect(fake.scripts.has(theirs)).toBe(true);
  });

  it("stops where the edge's deployment moves while it cleans up", async () => {
    const fake = fakeCloudflare();
    const edge = fakeEdge(fake);
    const older = edge.deploy();
    const old = edge.deploy();
    const live = edge.deploy();
    edge.serve([{ versionId: live.versionId, percentage: 100 }]);
    const retired: string[] = [];
    const cache = {
      retireScope: (input: RetireScopeInput) => {
        retired.push(input.scopeId);
        // A rollback to it, made while this cleanup retires it.
        edge.serve([
          {
            versionId: input.scopeId === old.deploymentId ? old.versionId : live.versionId,
            percentage: 100,
          },
        ]);
        return Promise.resolve({ kind: 'retired' as const });
      },
    };

    await expect(
      retainDeployments({
        scope: scopeOf(fake),
        names: NAMES,
        keep: 0,
        deploymentId: live.deploymentId,
        cache,
        lettable: EVERY,
        now: () => NOW,
      }),
    ).rejects.toThrow("shop-edge's deployment changed while this run cleaned up");
    // What the edge serves now is never deleted, nor anything more on the old reading.
    expect(retired).toStrictEqual([old.deploymentId]);
    expect(fake.scripts.has(old.scriptName)).toBe(true);
    expect(fake.scripts.has(older.scriptName)).toBe(true);
  });

  it('retires a scope before its Functions go, so a run stopped between does both again', async () => {
    const fake = fakeCloudflare();
    const edge = fakeEdge(fake);
    const old = edge.deploy();
    const live = edge.deploy();
    edge.serve([{ versionId: live.versionId, percentage: 100 }]);
    const present: boolean[] = [];
    const cache = {
      retireScope: (input: RetireScopeInput) => {
        present.push(fake.scripts.has(old.scriptName));

        expect(input.scopeId).toBe(old.deploymentId);

        return Promise.resolve({ kind: 'retired' as const });
      },
    };
    const input = {
      scope: scopeOf(fake),
      names: NAMES,
      keep: 0,
      deploymentId: live.deploymentId,
      cache,
      lettable: EVERY,
      now: () => NOW,
    };
    // The run stops as it deletes the Functions.
    fake.fail({ method: 'DELETE', path: `/workers/scripts/${old.scriptName}` }, 500, {
      times: CLIENT_ATTEMPTS,
    });

    await expect(retainDeployments(input)).rejects.toThrow('injected');
    expect(fake.scripts.has(old.scriptName)).toBe(true);

    const again = await retainDeployments(input);

    expect(again.deleted).toStrictEqual([old.deploymentId]);
    expect(present).toStrictEqual([true, true]);
    expect(fake.scripts.has(old.scriptName)).toBe(false);
  });

  it('leaves to the next run what the agent of this one may not retire', async () => {
    const fake = fakeCloudflare();
    const edge = fakeEdge(fake);
    const older = edge.deploy();
    const before = edge.deploy();
    const live = edge.deploy();
    edge.serve([{ versionId: live.versionId, percentage: 100 }]);
    const stopped = functionScriptName(NAMES.project, createId('dpl'), 'app');
    fake.scripts.set(stopped, scriptOf(stopped, LONG_AGO));
    const { retired, cache } = retiring();
    const scripts = [...fake.scripts.keys()].filter((name) => name !== stopped);

    const retention = await retainDeployments({
      scope: scopeOf(fake),
      names: NAMES,
      keep: 0,
      deploymentId: live.deploymentId,
      cache,
      lettable: lettable(NAMES, scripts, [live.deploymentId, before.deploymentId, undefined]),
      now: () => NOW,
    });

    expect(retention).toStrictEqual({
      kept: [live.deploymentId],
      deleted: [older.deploymentId],
      left: [before.deploymentId],
      unread: [],
      orphans: [],
    });
    expect(retired).toStrictEqual([older.deploymentId]);
    expect(fake.scripts.has(before.scriptName)).toBe(true);
    expect(fake.scripts.has(stopped)).toBe(true);
  });

  it('deletes nothing the edge still sends requests to', async () => {
    const fake = fakeCloudflare();
    const edge = fakeEdge(fake);
    const old = edge.deploy();
    const live = edge.deploy();
    edge.serve([
      { versionId: live.versionId, percentage: 100 },
      // Held at none, as a run checking it leaves it: what it names stays as well.
      { versionId: old.versionId, percentage: 0 },
    ]);
    const { retired, cache } = retiring();

    const retention = await retainDeployments({
      scope: scopeOf(fake),
      names: NAMES,
      keep: 0,
      deploymentId: live.deploymentId,
      cache,
      lettable: EVERY,
      now: () => NOW,
    });

    expect(retention.kept).toStrictEqual([live.deploymentId, old.deploymentId]);
    expect(retention.deleted).toStrictEqual([]);
    expect(retired).toStrictEqual([]);
    expect(fake.scripts.has(old.scriptName)).toBe(true);
  });
});
