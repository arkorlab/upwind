#!/usr/bin/env node
/**
 * The experiment on real machines, from the developer's own:
 *
 *   node gcp/experiment.ts run --project <id>      plan, ask, create, measure, delete
 *   node gcp/experiment.ts plan                    what `run` would do and cost; touches nothing
 *   node gcp/experiment.ts status --project <id>   what is left in the project, and what was spent
 *   node gcp/experiment.ts down --project <id>     delete whatever is left
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';

import { Cloud, hasGcloud, type Machine } from './cloud.ts';
import { BUDGET, MARGIN, read, spent } from './ledger.ts';
import { cost, MACHINES } from './prices.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    project: { type: 'string' },
    region: { type: 'string', default: 'asia-northeast1' },
    machines: { type: 'string', default: 'e2-standard-4,c4d-standard-4' },
    minutes: { type: 'string', default: '75' },
    samples: { type: 'string', default: '50' },
    app: { type: 'string', default: 'fixtures/small' },
    scenarios: {
      type: 'string',
      default:
        'css,tailwind,client-text,client-logic,server-text,layout,shared-utility,multi-file,server-action,route-handler',
    },
    'skip-local': { type: 'boolean', default: false },
    yes: { type: 'boolean', default: false },
  },
});
const [command] = positionals;
const here = join(import.meta.dirname, '..');
const machines = values.machines.split(',');
const minutes = Number(values.minutes);
const say = (text: string) => console.log(text);

function plan(): number {
  say(
    `Region ${values.region}. One machine at a time, each deleted by Compute Engine after ${minutes} minutes whatever happens here:`,
  );
  let total = 0;
  for (const machine of machines) {
    const most = cost(machine, minutes / 60, 5);
    total += most;
    const { vcpu, gib } = MACHINES[machine]!;
    say(
      `  ${machine} (${vcpu} vCPU, ${gib} GiB): at most $${most.toFixed(2)} with its disk, address and 5 GiB out`,
    );
  }
  say(
    `At most $${total.toFixed(2)} at list prices. Spent or reserved so far: $${spent().toFixed(2)} of $${BUDGET}, $${MARGIN} of it never used.`,
  );
  return total;
}

function bench(name: string, args: string[]): Promise<void> {
  return new Promise((done) => {
    const out = join(here, 'results', 'gcp', `${name}.json`);
    mkdirSync(join(here, 'results', 'gcp'), { recursive: true });
    say(`\n== ${name}`);
    const child = spawn(
      process.execPath,
      [
        'bench/hmr.ts',
        '--app',
        values.app,
        '--samples',
        values.samples,
        '--scenarios',
        values.scenarios,
        '--out',
        out,
        ...args,
      ],
      { cwd: here, stdio: 'inherit' },
    );
    child.on('exit', (code) => {
      if (code !== 0) say(`${name} failed with ${code}; going on`);
      done();
    });
  });
}

async function measure(machine: Machine) {
  const common = [
    '--ssh-config',
    machine.sshConfig,
    '--label',
    machine.machine,
    '--link',
    `real ${values.region}`,
  ];
  await bench(`${machine.machine}-prototype-direct`, [
    '--target',
    'prototype',
    '--host',
    'direct',
    ...common,
  ]);
  await bench(`${machine.machine}-prototype-iap`, [
    '--target',
    'prototype',
    '--host',
    'iap',
    ...common,
  ]);
  if (spawnSync('mutagen', ['version']).status === 0) {
    await bench(`${machine.machine}-mutagen-direct`, [
      '--target',
      'mutagen',
      '--host',
      'direct',
      ...common,
    ]);
  } else
    say(
      'Mutagen is not installed, so that baseline is left out (brew install mutagen-io/mutagen/mutagen).',
    );
}

if (command === 'plan') {
  plan();
  process.exit(0);
}
if (!['run', 'status', 'down'].includes(command ?? '') || !values.project) {
  say(
    'node gcp/experiment.ts run|plan|status|down --project <id> [--machines a,b] [--minutes 75] [--samples 50]',
  );
  process.exit(1);
}
if (!hasGcloud())
  throw new Error('gcloud is not installed: https://cloud.google.com/sdk/docs/install');
const cloud = new Cloud(values.project, values.region);

if (command === 'status') {
  const { instances, disks } = await cloud.remaining();
  for (const { name, status } of instances) say(`machine ${name}: ${status}`);
  for (const { name } of disks) say(`disk ${name}`);
  if (instances.length + disks.length === 0) say('nothing left');
  for (const { name, machine, reserved, settled } of read())
    say(
      `${name} ${machine}: ${settled === undefined ? `up to $${reserved.toFixed(2)} (still reserved)` : `$${settled.toFixed(2)}`}`,
    );
  say(`$${spent().toFixed(2)} of $${BUDGET}`);
} else if (command === 'down') {
  await cloud.down();
  say('deleted');
} else {
  if (Number(process.versions.node.split('.')[0]) < 24)
    throw new Error(`Node.js 24 or later is needed, and this is ${process.version}`);
  if (spent() + plan() > BUDGET - MARGIN)
    throw new Error('that does not fit in what is left of the budget');
  if (!values.yes) {
    const ask = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await ask.question(`Create these in the project "${values.project}"? [y/N] `);
    ask.close();
    if (answer.trim().toLowerCase() !== 'y') process.exit(1);
  }
  let stopping = false;
  const clean = async () => {
    if (stopping) return;
    stopping = true;
    say('\ndeleting everything the experiment made');
    await cloud.down();
    const { instances, disks } = await cloud.remaining();
    say(
      instances.length + disks.length === 0
        ? 'nothing is left in the project'
        : 'SOMETHING IS LEFT: run `down` again',
    );
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.on(signal, () => void clean().finally(() => process.exit(1)));
  try {
    if (!values['skip-local']) await bench('local', ['--target', 'local', '--link', 'none']);
    for (const type of machines) {
      say(`\ncreating ${type}`);
      const machine = await cloud.create(type, minutes);
      await cloud.ready(machine);
      await measure(machine);
      await cloud.down();
    }
  } finally {
    await clean();
  }
  say(`\nResults are in ${join(here, 'results', 'gcp')}. Spent about $${spent().toFixed(2)}.`);
}
