/**
 * Runs one scenario, and writes down everything that was measured.
 *
 *     node src/run.ts --app <directory> --scenario simultaneous --worktrees 5 --out <directory>
 *
 * The options are in `README.md`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { now } from './browser.ts';
import { machineUsage } from './resources.ts';
import { SCENARIOS } from './scenarios.ts';
import { memoryGroup, removeGroup } from './servers.ts';
import { LimitReached, Session, type SessionOptions } from './session.ts';
import { workloadOf } from './workload.ts';
import { commitOf, diskOfAll, removeWorktree } from './worktrees.ts';

const { values } = parseArgs({
  allowNegative: true,
  options: {
    app: { type: 'string' },
    out: { type: 'string' },
    scenario: { type: 'string', default: 'edits' },
    workload: { type: 'string' },
    worktrees: { type: 'string', default: '1' },
    edits: { type: 'string', default: '10' },
    kinds: { type: 'string', default: 'css,client-text,client-logic,server-text,server-data' },
    background: { type: 'string', default: 'build,typecheck,test' },
    'pause-ms': { type: 'string', default: '250' },
    'timeout-ms': { type: 'string', default: '30000' },
    'base-port': { type: 'string', default: '4100' },
    'save-mode': { type: 'string', default: 'in-place' },
    seed: { type: 'string', default: '1' },
    minutes: { type: 'string', default: '10' },
    routes: { type: 'string', default: '50' },
    'server-command': { type: 'string' },
    'memory-limit-mib': { type: 'string' },
    'min-available-mib': { type: 'string', default: '1024' },
    'sample-ms': { type: 'string', default: '1000' },
    label: { type: 'string', default: 'local' },
    'keep-worktrees': { type: 'boolean', default: false },
  },
});

function number(name: keyof typeof values): number {
  const value = Number(values[name]);
  if (!Number.isFinite(value) || value < 0) throw new Error(`--${name} takes a number`);
  return value;
}

function list(text: string): string[] {
  return text.split(',').filter((each) => each !== '');
}

if (values.app === undefined || values.out === undefined) throw new Error('--app and --out are needed');
const scenario = SCENARIOS[values.scenario];
if (scenario === undefined) {
  throw new Error(`--scenario is one of ${Object.keys(SCENARIOS).join(', ')}`);
}
if (values['save-mode'] !== 'in-place' && values['save-mode'] !== 'atomic') {
  throw new Error('--save-mode is in-place or atomic');
}
const app = path.resolve(values.app);
const out = path.resolve(values.out);
mkdirSync(out, { recursive: false });

const limit = values['memory-limit-mib'];
const options: SessionOptions = {
  app,
  out,
  worktrees: number('worktrees'),
  edits: number('edits'),
  kinds: list(values.kinds),
  background: list(values.background),
  pauseMs: number('pause-ms'),
  timeoutMs: number('timeout-ms'),
  basePort: number('base-port'),
  saveMode: values['save-mode'],
  seed: number('seed'),
  minutes: number('minutes'),
  routes: number('routes'),
  serverCommand: values['server-command'] ?? null,
  group: limit === undefined ? null : memoryGroup(`workload-${process.pid}`, Number(limit)),
  minAvailableMib: number('min-available-mib'),
  sampleMs: number('sample-ms'),
};

const workload = workloadOf(app, values.workload);
const startedAt = now();
const session = new Session(workload, options);
let result = 'completed';
let error: string | null = null;
try {
  await Promise.race([scenario(session), session.limitReached]);
} catch (failure) {
  // A page may fail a moment before its server is seen to have ended, which is the reason to give.
  const reason = session.limitReached.catch((limit: unknown) => limit);
  const caught = await Promise.race([reason, sleep(2000, failure)]);
  result = caught instanceof LimitReached ? caught.result : 'failed';
  error = caught instanceof Error ? caught.message : String(caught);
  if (result === 'failed') console.error(caught);
}
await session.close();

const directories = session.agents.map(({ worktree }) => worktree.directory);
writeFileSync(
  path.join(out, 'run.json'),
  `${JSON.stringify(
    {
      schema: 1,
      label: values.label,
      scenario: values.scenario,
      result,
      error,
      startedAt: new Date(startedAt).toISOString(),
      seconds: Math.round((now() - startedAt) / 1000),
      workload: workload.name,
      routes: workload.routes.length,
      commit: await commitOf(app),
      // Neither the paths of the machine nor its name: results are for others to read.
      options: { ...options, app: undefined, out: undefined, group: undefined, memoryLimitMib: limit },
      worktreesMib: directories.length === 0 ? 0 : await diskOfAll(directories),
      machine: {
        cpu: os.cpus()[0]?.model,
        ...machineUsage(),
        platform: `${os.type()} ${os.release()} ${os.arch()}`,
        node: process.version,
      },
    },
    null,
    2,
  )}\n`,
);
if (!values['keep-worktrees']) {
  for (const { id } of session.agents) await removeWorktree(app, id);
}
if (options.group !== null) removeGroup(options.group);
console.log(`${values.scenario}: ${result}${error === null ? '' : `\n${error}`}`);
process.exit(result === 'failed' ? 1 : 0);
