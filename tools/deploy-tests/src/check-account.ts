import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { liveAccount } from '../../../packages/upwind/test/deploy/live-account.ts';
import { ADAPTER_ENV, type AdapterName } from './account/adapter.ts';
import { RELAY_ENV } from './account/client.ts';
import {
  FAKE_ACCOUNT,
  FAKE_DOMAIN,
  FAKE_TOKEN,
  type FakeAccount,
  fakeAccount,
  heldBy,
} from './account/fake-account.ts';
import { FAKE_DOMAIN_ENV, FAKE_ORIGIN_ENV } from './account/fake-network.ts';
import { EMPTY_CACHE_ENV } from './account/opennext.ts';
import type { RelayReport } from './account/relay.ts';
import { INSTALLED_ENV } from './account/upwind.ts';
import { TARGET_ENV } from './target.ts';

/**
 * The account target, end to end and without an account: the three hooks, run as the suite's harness
 * runs them on a copy of `next-minimal`, with the relay between each adapter's own CLI and a
 * Cloudflare account held in memory (`account/fake-account.ts`).
 *
 *   node src/check-account.ts [--adapter upwind|opennext|vinext] [--upwind <directory>]
 *
 * What it holds a run to: that each adapter builds the application and deploys it with nothing the
 * relay refuses; that no request reached the account but with the relay's token, which no hook was
 * told; and that nothing of the application is on the account once its cleanup hook has run.
 *
 * What it cannot say is what only Cloudflare can: whether the Workers serve the application, and
 * how long a route takes to be there. OpenNext's cache is left empty, since what fills it is a
 * Worker run on Cloudflare.
 */

const TOOL = path.join(import.meta.dirname, '..');
const REPO = path.join(TOOL, '..', '..');
const FIXTURE = path.join(REPO, 'fixtures', 'next-minimal');
const ADAPTERS = ['upwind', 'opennext', 'vinext'] as const satisfies readonly AdapterName[];
const HOOK_MS = 900_000;
const READY_MS = 30_000;
const POLL_MS = 100;
/** Enough that no check waits for the budget: how it holds requests is its own test's. */
const LIMIT = '1000';
const RUN_ID = '12345678901';

function say(text: string): void {
  console.log(`check-account: ${text}`);
}

/**
 * What the fixture's copy takes: its sources, and nothing a build or an install left. Its images
 * drawn with `next/og` stay behind: OpenNext's build does not take them under this Next.js.
 */
function isSource(source: string): boolean {
  return !['.arkor', '.next', '.upwind', 'node_modules', 'og', 'og-aliased'].includes(
    path.basename(source),
  );
}

async function ended(child: ChildProcess, what: string): Promise<void> {
  const timer = setTimeout(() => child.kill('SIGKILL'), HOOK_MS);
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once('close', resolve);
      child.once('error', reject);
    });
    assert.equal(code, 0, `${what} exited ${String(code)}`);
  } finally {
    clearTimeout(timer);
  }
}

/** A hook as the harness starts it; what it printed on standard output. */
async function hook(name: string, appDir: string, env: NodeJS.ProcessEnv): Promise<string> {
  const child = spawn(path.join(TOOL, 'scripts', name), [], {
    cwd: appDir,
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let stdout = '';
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8');
  });
  await ended(child, name);
  return stdout;
}

/** The relay as a shard runs it, by its own command; where it listens. */
async function startRelay(root: string, account: FakeAccount) {
  const config = path.join(root, 'relay.json');
  const state = path.join(root, 'relay');
  writeFileSync(
    config,
    JSON.stringify({
      CLOUDFLARE_API_TOKEN: FAKE_TOKEN,
      CLOUDFLARE_ACCOUNT_ID: FAKE_ACCOUNT,
      DEPLOY_TESTS_DOMAIN: FAKE_DOMAIN,
      RUN_ID,
      API_BUDGET: LIMIT,
    }),
    { mode: 0o600 },
  );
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
      account.api,
    ],
    { stdio: ['ignore', 'inherit', 'inherit'] },
  );
  const ready = path.join(state, 'ready.json');
  const until = Date.now() + READY_MS;
  while (!existsSync(ready)) {
    assert.ok(Date.now() < until && child.exitCode === null, 'the relay did not start');
    await sleep(POLL_MS);
  }
  const { port } = JSON.parse(readFileSync(ready, 'utf8')) as { readonly port: number };
  return {
    url: `http://127.0.0.1:${String(port)}`,
    stop: async (): Promise<RelayReport> => {
      const over = ended(child, 'the relay');
      child.kill('SIGTERM');
      await over;
      return JSON.parse(readFileSync(path.join(state, 'report.json'), 'utf8')) as RelayReport;
    },
  };
}

async function checkAdapter(adapter: AdapterName, root: string, upwind: string): Promise<void> {
  const account = await fakeAccount();
  let disposed: (() => Promise<void>) | undefined;
  if (adapter === 'upwind') {
    // The deploy agent, as the account would run it: uploaded for a project named only now.
    account.onProject = async (project) => {
      const live = await liveAccount(project);
      disposed = () => live.dispose();
      account.cloudflare = live.fake;
      account.emptyBucket = async () => {
        const bucket = await live.stack.mf.getR2Bucket('ARTIFACTS', 'agent');
        for (const { key } of (await bucket.list()).objects) {
          await bucket.delete(key);
        }
      };
    };
  }
  const relay = await startRelay(root, account);
  const appDir = path.join(root, 'app');
  cpSync(FIXTURE, appDir, { recursive: true, filter: (source) => isSource(source) });
  // As the harness writes it beside each application (`PNPM_TEST_DIR_SETTINGS`, in Next.js's
  // `test/lib/create-next-install.js`): a dependency's build script is skipped, not refused.
  writeFileSync(
    path.join(appDir, 'pnpm-workspace.yaml'),
    'strictDepBuilds: false\nverifyDepsBeforeRun: false\n',
  );
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    [TARGET_ENV]: 'account',
    [ADAPTER_ENV]: adapter,
    [RELAY_ENV]: relay.url,
    [INSTALLED_ENV]: upwind,
    [EMPTY_CACHE_ENV]: '1',
    ADAPTER_DIR: REPO,
    ADAPTER_TEST_HARNESS_PID: String(process.pid),
    NEXT_TELEMETRY_DISABLED: '1',
    [FAKE_ORIGIN_ENV]: account.origin,
    [FAKE_DOMAIN_ENV]: FAKE_DOMAIN,
    NODE_OPTIONS: `--import=${path.join(TOOL, 'src', 'account', 'fake-network.ts')}`,
  };
  let report: RelayReport;
  try {
    say(`${adapter}: deploying a copy of next-minimal`);
    const printed = (await hook('e2e-deploy.sh', appDir, env)).split('\n').filter(Boolean);
    assert.equal(printed.length, 1, `the deploy hook printed more than a URL: ${printed.join()}`);
    const { hostname, protocol } = new URL(printed[0] ?? '');
    assert.equal(protocol, 'https:');
    assert.match(hostname, new RegExp(`^dt-${RUN_ID}-[0-9a-z]{9}\\.${FAKE_DOMAIN}$`, 'u'));
    say(`${adapter}: served; the account holds ${heldBy(account).join(', ')}`);
    assert.ok(account.cloudflare.scripts.size > 0, 'nothing was deployed');

    const logs = await hook('e2e-logs.sh', appDir, env);
    assert.match(logs, /^BUILD_ID: \S+$/mu, 'the logs name no build id');
    assert.match(logs, /^DEPLOYMENT_ID: dpl_\w+$/mu, 'the logs name no deployment');
    assert.match(logs, /^NEXT_SUPPORTS_IMMUTABLE_ASSETS: [01]$/mu, 'the logs say no assets');
    assert.ok(!logs.includes(FAKE_TOKEN), "the relay's token is in the logs");

    await hook('e2e-cleanup.sh', appDir, env);
    const workers = [...account.cloudflare.scripts.keys()];
    assert.deepEqual(workers, [], 'the cleanup hook left Workers on the account');
  } finally {
    report = await relay.stop();
    const held = heldBy(account);
    await disposed?.();
    await account.close();
    rmSync(appDir, { recursive: true, force: true });
    say(`${adapter}: ${JSON.stringify(report)}`);
    assert.deepEqual(held, [], 'the account still holds something of the run');
  }
  assert.deepEqual(report.refused, [], 'the relay refused something the adapter needs');
  assert.deepEqual(account.unauthorized, [], 'something asked the account without the relay');
}

const { values } = parseArgs({
  options: {
    adapter: { type: 'string', multiple: true },
    /** Where `account/install-upwind.ts` put the packed command. */
    upwind: { type: 'string' },
  },
  strict: true,
});
for (const adapter of values.adapter ?? ADAPTERS) {
  const known = ADAPTERS.find((name) => name === adapter);
  assert.ok(known !== undefined, `--adapter must be one of ${ADAPTERS.join(', ')}`);
  assert.ok(known !== 'upwind' || values.upwind !== undefined, 'upwind needs --upwind');
  const root = mkdtempSync(path.join(os.tmpdir(), 'upwind-deploy-tests-account-'));
  try {
    await checkAdapter(known, root, path.resolve(values.upwind ?? '.'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
say('every adapter deployed through the relay, and left nothing');
