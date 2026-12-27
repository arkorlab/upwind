#!/usr/bin/env node
/**
 * Measures the time from a save on the developer's machine to the change on the developer's screen.
 *
 *   node bench/hmr.ts --target local --app fixtures/small --samples 60 --out results/local.json
 *
 * Writes every sample, with the outliers and the failures.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { arch, cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { chromium } from 'playwright';

import { now, Probe } from './probe.ts';
import { apply, reader, type Scenario, SMALL } from './scenarios.ts';
import { summary } from './stats.ts';
import { type TargetName, TARGETS } from './targets.ts';

const { values } = parseArgs({
  options: {
    target: { type: 'string', default: 'local' },
    app: { type: 'string', default: 'fixtures/small' },
    scenarios: { type: 'string', default: 'all' },
    samples: { type: 'string', default: '60' },
    warmup: { type: 'string', default: '5' },
    pause: { type: 'string', default: '250' },
    port: { type: 'string', default: '3100' },
    host: { type: 'string', default: 'lab' },
    'ssh-config': { type: 'string' },
    'local-prefix': { type: 'string', default: '' },
    mutagen: { type: 'string', default: 'mutagen' },
    settle: { type: 'string' },
    /** What the link was set to, kept with the results. Measured conditions are not taken from it. */
    link: { type: 'string', default: 'none' },
    label: { type: 'string', default: '' },
    out: { type: 'string' },
  },
});

export interface Sample {
  scenario: string;
  revision: string;
  ok: boolean;
  /** From the save to the first task after the frame that shows it. */
  visibleMs?: number;
  domMs?: number;
  reloaded: boolean;
  stateKept?: boolean;
  /** Other values shown on the way: an older revision, or one that never existed. */
  others: string[];
  /** Relative to the save. Stages of the prototype's own are only there for the prototype. */
  stages: {
    seen?: number;
    sent?: number;
    acked?: number;
    apply?: number;
    bytes?: number;
    firstMessage?: number;
    lastMessage?: number;
    requests: { path: string; from: number; to?: number; bytes?: number }[];
  };
}

// A copy, so that a run never edits the application it was given, and each starts from the same source.
const given = resolve(values.app);
const workspace = mkdtempSync(join(tmpdir(), 'ur-bench-'));
const root = join(workspace, 'app');
cpSync(given, root, {
  recursive: true,
  filter: (from) => !/^(node_modules|\.next|\.git)(\/|$)/.test(relative(given, from)),
});
execFileSync('git', ['init', '-q'], { cwd: root });
execFileSync('git', ['add', '-A'], { cwd: root });
const target = values.target as TargetName;
if (target === 'local')
  execFileSync(
    'bash',
    ['-c', process.env.UR_LOCAL_INSTALL ?? 'pnpm install --frozen-lockfile --prefer-offline'],
    { cwd: root, stdio: 'ignore' },
  );

// What an earlier run left behind would answer in place of this one's server.
await new Promise<void>((free, taken) => {
  const socket = connect(Number(values.port), 'localhost');
  socket.on('connect', () => taken(new Error(`something listens on ${values.port} already`)));
  socket.on('error', () => free());
});
const started = now();
const running = await TARGETS[target]({
  root,
  port: Number(values.port),
  host: values.host,
  mutagen: values.mutagen,
  localPrefix: values['local-prefix'].split(' ').filter(Boolean),
  ...(values['ssh-config'] && { sshConfig: resolve(values['ssh-config']) }),
  ...(values.settle && { sync: { settleMs: Number(values.settle) } }),
});
const devReadyMs = now() - started;
const browser = await chromium.launch();
const page = await browser.newPage();
const pageErrors: string[] = [];
page.on('pageerror', (error) => pageErrors.push(error.message));

const navigated = now();
const probe = await Probe.open(page, running.url);
const firstPageMs = now() - navigated;
const calibrationErrorMs = await probe.calibrate();
const clockCheckMs = await probe.clockCheck();

/** Measured, and not what the link was set to. */
let roundTripMs: ReturnType<typeof summary> | undefined;
if (running.ping) {
  const trips: number[] = [];
  for (let i = 0; i < 50; i += 1) {
    const from = now();
    await running.ping();
    trips.push(now() - from);
    await new Promise((r) => setTimeout(r, 20));
  }
  roundTripMs = summary(trips);
}

const all = existsSync(join(given, 'scenarios.ts'))
  ? ((await import(join(given, 'scenarios.ts'))).default as Scenario[])
  : SMALL;
const wanted = values.scenarios.split(',');
const scenarios = all.filter(({ name }) => values.scenarios === 'all' || wanted.includes(name));
const samples: Sample[] = [];
let revision = 100;
const pause = () =>
  new Promise((r) => setTimeout(r, Number(values.pause) * (0.6 + Math.random() * 0.8)));

/** Asks from the page until the answer is the expected one. Returns when that answer had arrived. */
async function ask(scenario: Scenario, name: string, save: () => void) {
  const action = scenario.click?.(name);
  const request = scenario.fetch?.(name);
  probe.events.length = 0;
  const savedAt = now();
  save();
  const others: string[] = [];
  while (now() - savedAt < 15_000) {
    const answer = await page
      .evaluate(
        async ([wantedAction, wantedRequest]) => {
          if (wantedRequest) {
            const response = await fetch(wantedRequest.path, { cache: 'no-store' });
            const body = await response.text();
            return {
              ok: wantedRequest.status
                ? response.status === wantedRequest.status
                : body.includes(wantedRequest.text!),
              value: String(response.status),
            };
          }
          const button = document.querySelector<HTMLElement>(wantedAction!.selector)!;
          const before = button.dataset.runs;
          button.click();
          const until = performance.now() + 5000;
          while (button.dataset.runs === before && performance.now() < until)
            await new Promise((r) => setTimeout(r, 1));
          return { ok: button.textContent === wantedAction!.text, value: button.textContent ?? '' };
        },
        [action, request] as const,
      )
      .catch((error: Error) => ({ ok: false, value: error.message.slice(0, 80) }));
    if (answer.ok)
      return { savedAt, reloaded: false, seen: { domAt: now(), paintedAt: now(), others } };
    if (others.at(-1) !== answer.value) others.push(answer.value);
  }
  return { savedAt, reloaded: false, seen: undefined };
}

const added: string[] = [];
for (const scenario of scenarios) {
  const count = Math.min(Number(values.samples), scenario.samples ?? Infinity);
  const warmup = scenario.name === 'route-removed' ? 0 : Math.min(Number(values.warmup), count);
  if (scenario.page && new URL(page.url()).pathname !== scenario.page) {
    await page.goto(running.url + scenario.page);
    await probe.calibrate();
  }
  // Three clicks of state that Fast Refresh must keep.
  const clicked = scenario.keepsState && (await page.locator('#count').count()) > 0;
  if (clicked) for (let i = 0; i < 3; i += 1) await page.click('#count');
  for (let i = 0; i < count + warmup; i += 1) {
    const name = scenario.name === 'route-removed' ? added.pop() : `r${(revision += 1)}`;
    if (!name) break;
    if (scenario.name === 'route-added') added.push(name);
    const edits = scenario.edits(name, reader(running.root));
    const save = () => apply(running.root, edits);
    const countBefore = clicked ? await page.textContent('#count') : undefined;
    const batchesBefore = running.batches.length;
    const result = scenario.expect
      ? await probe.measure(scenario.expect(name), save)
      : await ask(scenario, name, save);
    await pause();
    const { savedAt, seen, reloaded } = result;
    const batch = running.batches[batchesBefore];
    // The trace is on `performance.now()`, whose origin is this process's start.
    const shift = now() - performance.now() - savedAt;
    const messages = probe.events.filter(({ kind }) => kind === 'ws').map(({ at }) => at - savedAt);
    const sample: Sample = {
      scenario: scenario.name,
      revision: name,
      ok: seen !== undefined,
      reloaded,
      others: seen?.others ?? [],
      ...(seen && { visibleMs: seen.paintedAt - savedAt, domMs: seen.domAt - savedAt }),
      ...(clicked && {
        stateKept: (await page.textContent('#count').catch(() => '')) === countBefore,
      }),
      stages: {
        ...(batch && {
          seen: batch.seenAt + shift,
          sent: batch.sentAt + shift,
          acked: batch.ackedAt + shift,
          apply: batch.applyMs,
          bytes: batch.bytes,
        }),
        ...(messages.length > 0 && { firstMessage: messages[0]!, lastMessage: messages.at(-1)! }),
        requests: probe.events
          .filter(({ kind }) => kind === 'request')
          .map(({ at, detail }) => {
            const answered = probe.events.find(
              (e) => e.kind === 'response' && e.at >= at && e.detail === detail.replace(' rsc', ''),
            );
            return {
              path: detail,
              from: at - savedAt,
              ...(answered && { to: answered.at - savedAt, bytes: answered.bytes }),
            };
          }),
      },
    };
    if (i >= warmup) samples.push(sample);
  }
  const mine = samples.filter((sample) => sample.scenario === scenario.name);
  const s = summary(mine.flatMap(({ visibleMs }) => visibleMs ?? []));
  console.log(
    `${scenario.name.padEnd(16)} n=${s.n} p50=${s.p50} p90=${s.p90} p95=${s.p95} max=${s.max}` +
      ` failed=${mine.filter(({ ok }) => !ok).length} reloads=${mine.filter(({ reloaded }) => reloaded).length}` +
      ` state-lost=${mine.filter(({ stateKept }) => stateKept === false).length}`,
  );
}

const transferred = running.transferred?.();
await browser.close();
await running.stop();
const next = JSON.parse(readFileSync(join(given, 'package.json'), 'utf8')).dependencies.next;
const result = {
  schema: 1,
  at: new Date().toISOString(),
  label: values.label,
  target,
  app: relative(join(import.meta.dirname, '..'), given),
  link: values.link,
  client: {
    platform: platform(),
    release: release(),
    arch: arch(),
    cpu: cpus()[0]?.model,
    cpus: cpus().length,
    memoryGiB: Math.round(totalmem() / 2 ** 30),
    node: process.version,
  },
  browser: `chromium ${browser.version()} headless`,
  next,
  options: {
    samples: Number(values.samples),
    warmup: Number(values.warmup),
    pauseMs: Number(values.pause),
    settle: values.settle,
    localPrefix: values['local-prefix'],
  },
  devReadyMs,
  firstPageMs,
  calibrationErrorMs,
  clockCheckMs,
  roundTripMs,
  transferred,
  pageErrors,
  summary: Object.fromEntries(
    scenarios.map(({ name, kind }) => {
      const mine = samples.filter(({ scenario }) => scenario === name);
      return [
        name,
        {
          kind,
          ...summary(mine.flatMap(({ visibleMs }) => visibleMs ?? [])),
          failed: mine.filter(({ ok }) => !ok).length,
          reloads: mine.filter(({ reloaded }) => reloaded).length,
          stale: mine.filter(({ others }) => others.length > 0).length,
          stateLost: mine.filter(({ stateKept }) => stateKept === false).length,
        },
      ];
    }),
  ),
  samples,
};
if (values.out) {
  mkdirSync(dirname(resolve(values.out)), { recursive: true });
  writeFileSync(
    values.out,
    `${JSON.stringify(result, (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v))}\n`,
  );
}
process.exit(0);
