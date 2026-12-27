import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import type { EditRecord } from '../src/agent.ts';
import { turnOf } from '../src/agent-script.ts';
import { type App, appFiles, routesOf, workloadFor } from '../src/app/files.ts';
import { SHAPES, type Size } from '../src/app/shape.ts';
import { applySteps } from '../src/edits.ts';
import { summarizeEdits, summarizeUsage } from '../src/report.ts';
import { machineUsage, Sampler, secondsOf } from '../src/resources.ts';
import { fairness, summarize } from '../src/stats.ts';
import { fillIn, foreignAgents, numberOf, tokenOf } from '../src/workload.ts';

const appOf = (size: Size, seed = 1): App => ({ name: size, seed, shape: SHAPES[size] });

function filesOf(app: App): Map<string, string> {
  return new Map([...appFiles(app)].map(({ path: file, text }) => [file, text]));
}

/** The application on disk, in a directory that is gone after the test. */
function written(app: App, use: (root: string) => void): void {
  const root = mkdtempSync(path.join(os.tmpdir(), 'workload-'));
  try {
    for (const [file, text] of filesOf(app)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    }
    use(root);
  } finally {
    rmSync(root, { recursive: true });
  }
}

test('each size has the routes it is named for', () => {
  const routes = (size: Size): number => routesOf(appOf(size)).length;
  assert.deepEqual(
    [routes('small'), routes('medium'), routes('large'), routes('xlarge')],
    [8, 80, 350, 749],
  );
});

test('the same seed writes the same application, and another seed another', () => {
  assert.deepEqual(filesOf(appOf('small')), filesOf(appOf('small')));
  assert.notDeepEqual(filesOf(appOf('small')), filesOf(appOf('small', 2)));
});

test('every module imported by a path of the application is there', () => {
  for (const size of ['medium', 'large'] as const) {
    const files = filesOf(appOf(size));
    const modules = [...files].filter(([file]) => /\.tsx?$/u.test(file));
    const missing = modules.flatMap(([file, text]) =>
      [...text.matchAll(/from '((?:@|\.{1,2})\/[^']+)'/gu)].flatMap(([, from = '']) => {
        const target = from.startsWith('@/')
          ? from.slice(2)
          : path.posix.join(path.posix.dirname(file), from);
        const found = ['', '.ts', '.tsx', '/index.ts'].some((end) => files.has(target + end));
        return found ? [] : [`${file}: ${from}`];
      }),
    );
    assert.deepEqual(missing, []);
  }
});

test('every edit of the workload applies to the application, one after another', () => {
  const app = appOf('small');
  written(app, (root) => {
    const { edits, routes } = workloadFor(app);
    const [route] = routes;
    assert.ok(route);
    // Twice: what one leaves is what the next finds.
    for (let round = 0; round < 2; round += 1) {
      for (const [at, edit] of edits.entries()) {
        const revision = { agent: 3, revision: 1 + at + round * edits.length };
        const { steps } = fillIn(edit, route, revision);
        assert.ok(applySteps(root, steps, at % 2 === 0 ? 'in-place' : 'atomic').files.length > 0);
        assert.doesNotMatch(JSON.stringify(steps), /\{(?:name|area|token|number|rev)\}/u);
      }
    }
  });
});

test('a scripted agent does the same for the same seed, and each turn finds its files', () => {
  const app = appOf('small');
  const route = routesOf(app)[0];
  assert.ok(route);
  written(app, (root) => {
    for (let revision = 1; revision <= 20; revision += 1) {
      const turn = turnOf(1, route, { agent: 0, revision });
      assert.deepEqual(turn, turnOf(1, route, { agent: 0, revision }));
      for (const { step } of turn.saves) applySteps(root, [step], 'in-place');
      const panel = readFileSync(path.join(root, `features/${route.name}/panel.tsx`), 'utf8');
      const imported = /import \{ extra \} from '\.\/([^']+)'/u.exec(panel)?.[1] ?? '';
      const module = readFileSync(path.join(root, `features/${route.name}/${imported}.ts`), 'utf8');
      assert.ok(module.includes(tokenOf({ agent: 0, revision })));
    }
  });
});

test('an edit cannot leave its worktree', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'workload-'));
  assert.throws(() => applySteps(root, [{ do: 'write', file: '../x', text: '' }], 'in-place'));
  rmSync(root, { recursive: true });
});

test("another agent's revision is seen, and one's own is not one", () => {
  assert.deepEqual(foreignAgents('w1-r2 and w12-r3, not xw3-r1', 1), [12]);
  assert.deepEqual(foreignAgents('w1-r2', 1), []);
  assert.notEqual(numberOf({ agent: 0, revision: 9999 }), numberOf({ agent: 1, revision: 0 }));
});

test('no tail is claimed of too few samples', () => {
  const few = summarize([3, 1, 2]);
  assert.deepEqual([few?.median, few?.p95, few?.p99, few?.max], [2, null, null, 3]);
  const many = summarize(Array.from({ length: 101 }, (_, at) => at));
  assert.deepEqual([many?.median, many?.p95, many?.p99], [50, 95, 99]);
  assert.equal(summarize([]), null);
});

test('fairness is 1 when all are alike, and falls as they differ', () => {
  assert.equal(fairness([5, 5, 5, 5]), 1);
  assert.equal(fairness([1, 0, 0, 0]), 0.25);
});

const record: EditRecord = {
  agent: 0,
  kind: 'css',
  effect: 'fast-refresh',
  revision: 1,
  savedAt: 0,
  savingMs: 0,
  latencyMs: 50,
  observedMs: 52,
  ok: true,
  failure: null,
  fullReload: false,
  reloadedBefore: false,
  stateKept: true,
  between: [],
  leaked: [],
  bytesSaved: 1,
};

test('a failed edit is counted, and is in no latency', () => {
  const entry = { at: 0, phase: 'p' };
  const [summary] = summarizeEdits([
    { ...entry, ...record },
    { ...entry, ...record, agent: 1, latencyMs: 150 },
    { ...entry, ...record, ok: false, latencyMs: null, stateKept: null },
  ]);
  assert.deepEqual(
    [summary?.attempted, summary?.failed, summary?.latency?.n, summary?.latency?.median],
    [3, 1, 2, 100],
  );
  assert.equal(summary?.worstAgentMedian, 150);
});

test('what servers hold is the most of any one sample, and not a sum of peaks', () => {
  const machine = { availableMib: 1000, totalMib: 2000, busySeconds: 0, cpus: 2 };
  const tree = (pssMib: number, cpuSeconds: number) => ({
    processes: 1,
    rssMib: pssMib * 2,
    pssMib,
    cpuSeconds,
  });
  const [usage] = summarizeUsage([
    { at: 0, phase: 'p', machine, trees: { 'server-0': tree(100, 1), 'server-1': tree(10, 1) } },
    {
      at: 2000,
      phase: 'p',
      machine: { ...machine, busySeconds: 2 },
      trees: { 'server-0': tree(20, 2), 'server-1': tree(60, 3) },
    },
  ]);
  assert.deepEqual(
    [usage?.serversPeakMib, usage?.serversCpuSeconds, usage?.machineBusyShare],
    [110, 3, 0.5],
  );
});

test('the time `ps` writes is read, with days and without', () => {
  assert.equal(secondsOf('01:02'), 62);
  assert.equal(secondsOf('2-03:04:05'), 2 * 86_400 + 3 * 3600 + 4 * 60 + 5);
  assert.equal(secondsOf('0:01.50'), 1.5);
});

test('the sampler finds this process, and the machine it is on', () => {
  const sampler = new Sampler();
  sampler.follow('self', process.pid);
  const { self } = sampler.sample();
  assert.ok(self !== undefined && self.processes >= 1 && self.rssMib > 10);
  assert.ok(machineUsage().availableMib > 0);
});
