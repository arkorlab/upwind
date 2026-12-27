import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';

const scratch = mkdtempSync(join(tmpdir(), 'ur-cloud-'));
process.env.UPWIND_REMOTE_STATE = scratch;
process.env.FAKE_GCLOUD = scratch;
process.env.PATH = join(import.meta.dirname, 'bin') + delimiter + process.env.PATH;
globalThis.fetch = (async () => new Response('198.51.100.7\n')) as typeof fetch;

const { Cloud } = await import('../gcp/cloud.ts');
const { read, spent } = await import('../gcp/ledger.ts');
const calls = () => readFileSync(join(scratch, 'calls'), 'utf8');

test('a machine ends by itself, is reached over SSH only, and leaves nothing behind', async () => {
  const cloud = new Cloud('p', 'asia-northeast1');
  const machine = await cloud.create('e2-standard-4', 75);
  const create = calls()
    .split('\n')
    .find((line) => line.includes('instances create'))!;
  for (const flag of [
    '--max-run-duration=75m',
    '--instance-termination-action=DELETE',
    '--labels=experiment=upwind-remote',
    '--boot-disk-auto-delete',
    '--no-service-account',
    '--no-scopes',
  ])
    assert.ok(create.includes(flag), flag);
  const rule = calls()
    .split('\n')
    .find((line) => line.includes('firewall-rules create'))!;
  assert.match(
    rule,
    /--allow=tcp:22,icmp .*--source-ranges=198\.51\.100\.7\/32,35\.235\.240\.0\/20/,
  );
  assert.match(readFileSync(machine.sshConfig, 'utf8'), /HostName 192\.0\.2\.1/);
  assert.ok(spent() > 0.8, 'its whole time is reserved');

  await cloud.down();
  assert.ok(spent() < 0.7, 'and given back');
  const { instances, disks } = await cloud.remaining();
  assert.deepEqual([instances, disks], [[], []]);
  const state = JSON.parse(readFileSync(join(scratch, 'state.json'), 'utf8'));
  assert.deepEqual([state.networks, state.subnets, state['firewall-rules']], [[], [], []]);
  await cloud.down();
});

test('a machine that could not be made keeps its reservation until `down` has looked', async () => {
  const before = spent();
  const cloud = new Cloud('p', 'asia-northeast1');
  process.env.FAKE_GCLOUD_QUOTA = '1';
  await assert.rejects(cloud.create('e2-standard-4', 75), /Quota/);
  assert.ok(spent() > before + 0.8);
  await cloud.down();
  assert.ok(read().every(({ settled }) => settled !== undefined));
});
