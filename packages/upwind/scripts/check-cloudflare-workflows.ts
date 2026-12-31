/* eslint-disable unicorn/no-keyword-prefix -- Matches the host registration className field. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import {
  UPWIND_CLOUDFLARE_WORKFLOWS_ENV,
  UPWIND_DURABLE_OBJECTS_ENV,
} from '@stayingupwind/core/paas';

import { d1, durableObject, kv, workflow } from '../../sdk/src/named.ts';
import { type LocalResources, startLocalResources } from '../src/resources/local.ts';

/** Native local engine smoke test: no credentials, account resources, or Next.js build. */
const project = await mkdtemp(path.join(os.tmpdir(), 'upwind-cloudflare-workflows-'));
const before = process.env[UPWIND_CLOUDFLARE_WORKFLOWS_ENV];
const beforeObjects = process.env[UPWIND_DURABLE_OBJECTS_ENV];
const PHASE_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 100;

const RERUN = 'Reproduce with pnpm check:cloudflare-workflows.';

// A failed start returns a disposable handle and reports the cause on stderr. Retry only the
// runtime's explicit startup timeout, never an assertion failure or a started Workflow.
async function startFixture(): Promise<LocalResources> {
  const warn = console.warn;
  let timeout: string | undefined;
  console.warn = (...args: unknown[]) => {
    const [message] = args;
    if (typeof message === 'string' && message.includes('local storage did not come up within')) {
      timeout = message;
    }
    warn(...args);
  };
  try {
    const resources = await startLocalResources(project, { answersSignals: true });
    if (timeout === undefined) return resources;
    await resources.dispose();
    warn('Cloudflare Workflows startup recovery timed out. Retrying once after cleanup.');
  } finally {
    console.warn = warn;
  }
  return startLocalResources(project, { answersSignals: true });
}

// Bound a pending native RPC as well as the time spent polling between responses.
async function within<T>(operation: Promise<T>, remaining = PHASE_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(
            new Error(`Timed out waiting for a response (limit ${String(PHASE_TIMEOUT_MS)} ms)`),
          );
        }, remaining);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

let resources: LocalResources | undefined;
let phase = 'fixture setup';
const started = performance.now();
try {
  process.env['CLOUDFLARE_CF_FETCH_ENABLED'] = 'false';
  await mkdir(path.join(project, 'node_modules', '@stayingupwind'), { recursive: true });
  await symlink(
    path.resolve(import.meta.dirname, '../../adapter'),
    path.join(project, 'node_modules', '@stayingupwind', 'adapter'),
  );
  await writeFile(
    path.join(project, 'job.ts'),
    `import { WorkflowEntrypoint } from 'cloudflare:workers';
export class Job extends WorkflowEntrypoint {
  async run(event, step) {
    await step.do('store', async () => { await this.env.UPWIND_KV.put('workflow-proof', event.payload.value); });
    const approval = await step.waitForEvent('approval', {type: 'approved', timeout: '1 minute'});
    return step.do('finish', async () => ({value: await this.env.UPWIND_KV.get('workflow-proof'), approved: approval.payload}));
  }
}`,
  );
  await writeFile(
    path.join(project, 'broken.ts'),
    "import {WorkflowEntrypoint} from 'cloudflare:workers';export class Broken extends WorkflowEntrypoint {async run(){return null;}}throw new Error('expected isolated local Workflow startup failure');",
  );
  await writeFile(
    path.join(project, 'counter.ts'),
    "import {DurableObject} from 'cloudflare:workers';export class Counter extends DurableObject {fetch(){return new Response('healthy object');}}",
  );
  process.env[UPWIND_DURABLE_OBJECTS_ENV] = JSON.stringify([
    { name: 'COUNTERS', module: 'counter.ts', className: 'Counter' },
  ]);
  process.env[UPWIND_CLOUDFLARE_WORKFLOWS_ENV] = JSON.stringify([
    { name: 'JOBS', module: 'job.ts', className: 'Job' },
    { name: 'BROKEN', module: 'broken.ts', className: 'Broken' },
    { name: 'COUNTERS', module: 'job.ts', className: 'Job' },
  ]);
  phase = 'native startup and recovery from BROKEN';
  resources = await startFixture();
  const jobs = workflow<{ value: string }>('JOBS');
  assert.ok(jobs, 'healthy local Workflow binding was not published after startup recovery');
  assert.equal(workflow('BROKEN'), undefined);
  assert.equal(workflow('COUNTERS'), undefined);
  assert.ok(d1('UPWIND_D1'));
  assert.ok(kv('UPWIND_KV'));
  phase = 'COUNTERS fetch https://object.test/';
  const counters = durableObject('COUNTERS');
  assert.ok(counters);
  const response = await within(counters.getByName('first').fetch('https://object.test/'));
  assert.equal(await within(response.text()), 'healthy object');
  phase = 'JOBS create';
  const run = await within(jobs.create({ params: { value: 'native storage' } }));
  assert.equal(typeof run.id, 'string');
  phase = 'JOBS sendEvent approved';
  await within(run.sendEvent({ type: 'approved', payload: true }));
  phase = 'JOBS status';
  const until = performance.now() + PHASE_TIMEOUT_MS;
  let result = await within(run.status());
  while (result.status !== 'complete') {
    phase = `JOBS status (last state: ${result.status})`;
    assert.notEqual(result.status, 'errored', JSON.stringify(result));
    assert.notEqual(result.status, 'terminated', JSON.stringify(result));
    await delay(POLL_INTERVAL_MS);
    const remaining = until - performance.now();
    assert.ok(remaining > 0, `JOBS did not complete within ${String(PHASE_TIMEOUT_MS)} ms`);
    result = await within(run.status(), remaining);
  }
  phase = 'JOBS output and watched files';
  assert.deepEqual(result.output, { value: 'native storage', approved: true });
  assert.equal(resources.watchedFiles?.includes(path.join(project, 'job.ts')), true);
  console.log('Cloudflare Workflows: native steps, events, storage and scoped SDK passed');
} catch (error) {
  const elapsed = Math.round(performance.now() - started);
  throw new Error(
    `Cloudflare Workflows failed during ${phase} (total ${String(elapsed)} ms). ${RERUN}`,
    { cause: error },
  );
} finally {
  await resources?.dispose();
  if (before === undefined) Reflect.deleteProperty(process.env, UPWIND_CLOUDFLARE_WORKFLOWS_ENV);
  else process.env[UPWIND_CLOUDFLARE_WORKFLOWS_ENV] = before;
  if (beforeObjects === undefined) Reflect.deleteProperty(process.env, UPWIND_DURABLE_OBJECTS_ENV);
  else process.env[UPWIND_DURABLE_OBJECTS_ENV] = beforeObjects;
  await rm(project, { recursive: true, force: true });
}
