import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ADAPTER_ENV, adapterName } from './adapter.ts';

/**
 * The three hooks, run as the suite's harness runs them, on a copy of `next-minimal`: the part of
 * `check-account.ts` that is the suite's, and so runs as whoever the suite runs as. What it is told
 * of the relay, the adapter and the account is in the environment it is started with, which the
 * hooks read as the harness's own (`suite-env.ts`).
 *
 *   ADAPTER_TEST_ADAPTER=… ADAPTER_TEST_RELAY_URL=… node src/account/check-hooks.ts
 */

const TOOL = path.join(import.meta.dirname, '..', '..');
const FIXTURE = path.join(TOOL, '..', '..', 'fixtures', 'next-minimal');
const HOOK_MS = 900_000;
/** What a build or an install left, which the copy has no use for. */
const LEFT = ['.arkor', '.next', '.upwind', 'node_modules'];
/** Its images drawn with `next/og`: OpenNext's build does not take them under this Next.js. */
const DRAWN = ['og', 'og-aliased'];

async function ended(child: ChildProcess, what: string): Promise<void> {
  // With everything it started, any of which can hold its output open.
  const timer = setTimeout(() => {
    if (child.pid !== undefined) {
      process.kill(-child.pid, 'SIGKILL');
    }
  }, HOOK_MS);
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

const adapter = adapterName();
const root = mkdtempSync(path.join(os.tmpdir(), 'deploy-tests-hooks-'));
const appDir = path.join(root, 'app');

/** A hook as the harness starts it; what it printed on standard output. */
async function hook(name: string): Promise<string> {
  const child = spawn(path.join(TOOL, 'scripts', name), [], {
    cwd: appDir,
    env: { ...process.env, ADAPTER_TEST_HARNESS_PID: String(process.pid) },
    stdio: ['ignore', 'pipe', 'inherit'],
    detached: true,
  });
  let stdout = '';
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8');
  });
  await ended(child, name);
  return stdout;
}

try {
  cpSync(FIXTURE, appDir, {
    recursive: true,
    filter: (source) => ![...DRAWN, ...LEFT].includes(path.basename(source)),
  });
  // As the harness writes it beside each application (`PNPM_TEST_DIR_SETTINGS`, in Next.js's
  // `test/lib/create-next-install.js`): a dependency's build script is skipped, not refused.
  writeFileSync(
    path.join(appDir, 'pnpm-workspace.yaml'),
    'strictDepBuilds: false\nverifyDepsBeforeRun: false\n',
  );
  console.log(`check-hooks: ${ADAPTER_ENV}=${adapter}: deploying a copy of next-minimal`);
  const deployed = await hook('e2e-deploy.sh');
  const printed = deployed.split('\n').filter((line) => line !== '');
  assert.equal(printed.length, 1, `the deploy hook printed more than a URL: ${printed.join(' ')}`);
  const { hostname, protocol } = new URL(printed[0] ?? '');
  assert.equal(protocol, 'https:');
  assert.match(hostname, /^dt-\d{1,11}-[\da-z]{9}\./u);

  const logs = await hook('e2e-logs.sh');
  assert.match(logs, /^BUILD_ID: \S+$/mu, 'the logs name no build id');
  assert.match(logs, /^DEPLOYMENT_ID: dpl_\w+$/mu, 'the logs name no deployment');
  assert.match(logs, /^NEXT_SUPPORTS_IMMUTABLE_ASSETS: [01]$/mu, 'the logs say nothing of assets');

  await hook('e2e-cleanup.sh');
  console.log(`check-hooks: ${adapter} deployed, was served, and was taken down`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
