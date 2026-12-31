import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { liveAccount } from '../../../packages/upwind/test/deploy/live-account.ts';
import {
  FAKE_ACCOUNT,
  FAKE_DOMAIN,
  FAKE_TOKEN,
  FakeAccount,
  heldBy,
} from '../test/account/fake-account.ts';
import { FAKE_DOMAIN_ENV, FAKE_ORIGIN_ENV } from '../test/account/fake-network.ts';
import { ADAPTER_ENV, ADAPTERS, type AdapterName } from './account/adapter.ts';
import { RELAY_ENV } from './account/client.ts';
import type { RelayReport } from './account/relay.ts';
import { INSTALLED_ENV } from './account/upwind.ts';
import { TARGET_ENV } from './target.ts';

/**
 * The account target, end to end and without an account: the three hooks (`account/check-hooks.ts`),
 * with the relay between each adapter's own CLI and a Cloudflare account held in memory
 * (`test/account/fake-account.ts`).
 *
 *   node src/check-account.ts [--adapter upwind|opennext|vinext] [--upwind <directory>] [--isolated]
 *
 * What it holds a run to: that each adapter builds the application and deploys it with nothing the
 * relay refuses; that no request reached the account but with the relay's token, which no hook was
 * told; and that nothing of the application is on the account once its cleanup hook has run. upwind
 * does it twice: with the application in one Function, as it fits, and with a Function held to less
 * than that, so that its routes are split across several, as those of an application over the size
 * Cloudflare takes a Worker at are.
 *
 * With `--isolated` the relay and the hooks run as a job runs them, each as a user of its own
 * (`scripts/account-job.sh`, set up before this and given this checkout as `adapter`), and what the
 * suite's user can reach is tried first (`account/probe.ts`). That takes a machine to change the
 * users of, so it is CI's; without it both run as whoever runs this.
 *
 * What it cannot say is what only Cloudflare can: whether the Workers serve the application, and
 * how long a route takes to be there. What fills OpenNext's cache is a Worker run on Cloudflare; it
 * is uploaded as in any deployment, and the account writes what is sent to it.
 */

const TOOL = path.join(import.meta.dirname, '..');
/** The most a Function may be, in bytes, as the deploy hook is told it. */
const FUNCTION_LIMIT_ENV = 'ADAPTER_TEST_FUNCTION_LIMIT_BYTES';
/** Of what the application weighs in one Function: less, and still more than any route needs. */
const HELD_TO = 0.95;
/** A Function that has routes, by the name of its Worker (`account/names.ts`). */
const APP_FUNCTION = /-app(?:-\d+)?$/u;
const READY_MS = 30_000;
const POLL_MS = 100;
/** Where the suite's user has its copy of this repository (`account-job.sh give`). */
const ISOLATED_REPO = '/srv/deploy-tests/adapter';
/** What the relay is told; the budget is enough that no check waits for it. */
const SETTINGS = {
  CLOUDFLARE_API_TOKEN: FAKE_TOKEN,
  CLOUDFLARE_ACCOUNT_ID: FAKE_ACCOUNT,
  DEPLOY_TESTS_DOMAIN: FAKE_DOMAIN,
  RUN_ID: '12345678901',
  API_BUDGET: '1000',
} as const;

interface Relay {
  readonly url: string;
  readonly stop: () => Promise<RelayReport>;
}

/** Who runs the relay, and who the hooks. */
interface Host {
  /** This repository, as the hooks have it. */
  readonly repository: string;
  readonly relay: (root: string, api: string) => Promise<Relay>;
  readonly hooks: (env: NodeJS.ProcessEnv) => Promise<void>;
}

/** A command to its end; what it printed, where that is asked for. */
async function command(
  file: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const child = spawn(file, args, { env, stdio: ['ignore', 'pipe', 'inherit'] });
  let stdout = '';
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8');
    process.stdout.write(chunk);
  });
  const [code] = (await once(child, 'close')) as [number | null];
  assert.equal(code, 0, `${path.basename(file)} ${args[0] ?? ''} exited ${String(code)}`);
  return stdout;
}

function reportIn(file: string): RelayReport {
  return JSON.parse(readFileSync(file, 'utf8')) as RelayReport;
}

/** Both as whoever runs this. */
const here: Host = {
  repository: path.join(TOOL, '..', '..'),
  relay: async (root, api) => {
    const config = path.join(root, 'relay.json');
    const state = path.join(root, 'relay');
    writeFileSync(config, JSON.stringify(SETTINGS), { mode: 0o600 });
    const child = spawn(
      process.execPath,
      [
        path.join(TOOL, 'src', 'account', 'job.ts'),
        'relay',
        '--config',
        config,
        '--state',
        state,
        '--api',
        api,
      ],
      { stdio: ['ignore', 'inherit', 'inherit'] },
    );
    const over = once(child, 'close');
    const ready = path.join(state, 'ready.json');
    const until = Date.now() + READY_MS;
    while (!existsSync(ready)) {
      assert.ok(Date.now() < until && child.exitCode === null, 'the relay did not start');
      await sleep(POLL_MS);
    }
    const { port } = JSON.parse(readFileSync(ready, 'utf8')) as { readonly port: number };
    return {
      url: `http://127.0.0.1:${String(port)}`,
      stop: async () => {
        child.kill('SIGTERM');
        await over;
        return reportIn(path.join(state, 'report.json'));
      },
    };
  },
  hooks: async (env) => {
    const script = path.join(TOOL, 'src', 'account', 'check-hooks.ts');
    await command(process.execPath, [script], { ...process.env, ...env });
  },
};

/** Each as a job's own user for it. */
const isolated: Host = {
  repository: ISOLATED_REPO,
  relay: async (root, api) => {
    const script = path.join(TOOL, 'scripts', 'account-job.sh');
    const printed = await command(script, ['relay', '--api', api], { ...process.env, ...SETTINGS });
    const url = printed.trim();
    const stop = async (): Promise<RelayReport> => {
      const report = path.join(root, 'report.json');
      await command(script, ['stop', report], process.env);
      return reportIn(report);
    };
    try {
      await command(script, ['probe'], { ...process.env, [RELAY_ENV]: url });
    } catch (error) {
      await stop();
      throw error;
    }
    return { url, stop };
  },
  hooks: async (env) => {
    await command(
      path.join(TOOL, 'scripts', 'account-job.sh'),
      ['suite', 'adapter', 'node', 'tools/deploy-tests/src/account/check-hooks.ts'],
      { ...process.env, ...env },
    );
  },
};

/** Have the deploy agent run, as the account would run it: for a project named only as it is locked. */
function runAgent(account: FakeAccount): () => Promise<void> {
  let live: Awaited<ReturnType<typeof liveAccount>> | undefined;
  account.onProject = async (project) => {
    live = await liveAccount(project);
    const bucket = await live.stack.mf.getR2Bucket('ARTIFACTS', 'agent');
    account.cloudflare = live.fake;
    account.emptyBucket = async () => {
      const { objects } = await bucket.list();
      for (const { key } of objects) {
        await bucket.delete(key);
      }
    };
  };
  return async () => live?.dispose();
}

interface CheckOptions {
  readonly host: Host;
  readonly root: string;
  readonly upwind: string;
  readonly functionLimit?: number;
}

/** The hooks run once, for an adapter; what each Function with routes of upwind's weighed. */
async function checkAdapter(adapter: AdapterName, options: CheckOptions): Promise<number[]> {
  const { host, root, functionLimit } = options;
  const account = await new FakeAccount().listen();
  const dispose = runAgent(account);
  let report: RelayReport | undefined;
  let held: readonly string[];
  try {
    const relay = await host.relay(root, account.api);
    try {
      const preload = path.join(host.repository, 'tools/deploy-tests/test/account/fake-network.ts');
      await host.hooks({
        [TARGET_ENV]: 'account',
        [ADAPTER_ENV]: adapter,
        [RELAY_ENV]: relay.url,
        [INSTALLED_ENV]: options.upwind,
        ...(functionLimit !== undefined && { [FUNCTION_LIMIT_ENV]: String(functionLimit) }),
        ADAPTER_DIR: host.repository,
        NEXT_TELEMETRY_DISABLED: '1',
        [FAKE_ORIGIN_ENV]: account.origin,
        [FAKE_DOMAIN_ENV]: FAKE_DOMAIN,
        NODE_OPTIONS: `--import=${preload}`,
      });
      // Read before the relay ends, which deletes whatever the cleanup hook did not.
      held = heldBy(account);
    } finally {
      report = await relay.stop();
    }
  } finally {
    await dispose();
    await account.close();
    console.log(`check-account: ${adapter}: ${JSON.stringify(report)}`);
  }
  assert.deepEqual(held, [], 'the cleanup hook left something on the account');
  assert.equal(account.routed.length, 1, 'the application had no hostname of its own');
  assert.deepEqual(report.refused, [], 'the relay refused something the adapter needs');
  assert.deepEqual(report.forbidden, [], 'the account refused the token');
  assert.deepEqual(report.left, [], 'the relay left something on the account');
  assert.deepEqual(account.unauthorized, [], 'something asked the account without the relay');
  if (adapter === 'opennext') {
    assert.equal(account.previews.length, 1, "nothing was there to fill OpenNext's cache");
    assert.ok(account.populated > 0, "nothing was put in OpenNext's cache");
  }
  return [...account.uploaded].filter(([name]) => APP_FUNCTION.test(name)).map(([, size]) => size);
}

const { values } = parseArgs({
  options: {
    adapter: { type: 'string', multiple: true, default: [...ADAPTERS] },
    /** Where `account/install-upwind.ts` put the packed command. */
    upwind: { type: 'string' },
    isolated: { type: 'boolean', default: false },
  },
  strict: true,
});

async function check(adapter: AdapterName, functionLimit?: number): Promise<number[]> {
  const root = mkdtempSync(path.join(os.tmpdir(), 'deploy-tests-account-'));
  try {
    return await checkAdapter(adapter, {
      host: values.isolated ? isolated : here,
      root,
      upwind: path.resolve(values.upwind ?? '.'),
      ...(functionLimit !== undefined && { functionLimit }),
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

for (const given of values.adapter) {
  const adapter = ADAPTERS.find((name) => name === given);
  assert.ok(adapter !== undefined, `--adapter must be one of ${ADAPTERS.join(', ')}`);
  assert.ok(adapter !== 'upwind' || values.upwind !== undefined, 'upwind needs --upwind');
  const [weight = 0, ...others] = await check(adapter);
  if (adapter !== 'upwind') {
    continue;
  }
  assert.ok(weight > 0 && others.length === 0, 'an application that fits one Function was split');
  const split = await check(adapter, Math.floor(weight * HELD_TO));
  assert.ok(split.length > 1, 'an application over the limit of a Function was not split');
  console.log(`check-account: upwind: split across ${String(split.length)} Functions`);
}
console.log('check-account: every adapter deployed through the relay, and left nothing');
