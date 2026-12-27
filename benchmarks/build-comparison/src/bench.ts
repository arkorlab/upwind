/**
 * Checks every application works, then times its builds.
 *
 *   node src/bench.ts [--work-dir <dir>] [--out <dir>] [--rounds 5] [--scenarios clean,cached,edit]
 *                     [--routes static|ssr] [--fixtures …] [--targets …] [--include-mismatched] [--preflight-only] [--no-browser]
 *
 * First, one clean build of every fixture on every target, served and probed in full. That is the
 * functional comparison, and it doubles as the warm-up. An application that fails it is left out
 * of the timed runs (unless `--include-mismatched`), because a build that does less is not a
 * faster build of the same thing.
 *
 * Then `--rounds` rounds. In each round, for each fixture and each scenario, every target builds
 * once, and the target that goes first moves along by one each round, so no target always builds
 * on the warmest or the coolest machine. Every timed build is served and probed again; only a run
 * whose every stage passed is counted. `results.json` is rewritten after each run.
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describeEnvironment } from './lib/environment.ts';
import { COMMON_OPTIONS, commonOptions, parseArgs } from './lib/options.ts';
import { stopOnSignals } from './lib/process.ts';
import {
  BENCH_ROOT,
  fixtureDir,
  INITIAL_EDIT_TOKEN,
  overlayDir,
  readEditToken,
} from './lib/workspace.ts';
import { type PreparedApp, readPrepared } from './prepare.ts';
import type { FixtureName } from './probes/index.ts';
import { prepareRoutes, ROUTE_COUNT } from './probes/routes.ts';
import { writeReport } from './report.ts';
import { RESULTS_SCHEMA_VERSION, type Results, type TargetDescription } from './results.ts';
import { runCase, type RunRecord, type Scenario, SCENARIOS } from './run-case.ts';
import type { Target } from './targets/types.ts';

const DEFAULT_ROUNDS = 5;
const MS_PER_S = 1000;
const MIB = 1024 * 1024;

async function overlayFiles(
  target: Target,
  fixture: FixtureName,
): Promise<{ path: string; kind: 'added' | 'replaced' }[]> {
  const root = overlayDir(target.name, fixture);
  if (!existsSync(root)) {
    return [];
  }
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)))
    .sort()
    .map((file) => ({
      path: file,
      kind: existsSync(path.join(fixtureDir(fixture), file)) ? 'replaced' : 'added',
    }));
}

async function describeTarget(
  target: Target,
  fixtures: readonly FixtureName[],
): Promise<TargetDescription> {
  const overlay: Record<string, { path: string; kind: 'added' | 'replaced' }[]> = {};
  for (const fixture of fixtures) {
    overlay[fixture] = await overlayFiles(target, fixture);
  }
  return {
    name: target.name,
    title: target.title,
    summary: target.summary,
    bundler: target.bundler,
    localServer: target.localServer,
    buildCommands: target.build.map((step) => ({
      phase: step.phase,
      command: step.command.join(' '),
    })),
    changes: target.changes,
    gaps: target.gaps,
    overlay,
  };
}

function describeRun(record: RunRecord): string {
  if (record.status !== 'ok' || record.build === null) {
    return `${record.status.toUpperCase()}: ${record.failure ?? ''}`;
  }
  const { build } = record;
  const seconds = (ms: number): string => `${(ms / MS_PER_S).toFixed(2)} s`;
  const adapter = build.adapterMs === null ? '' : ` + adapter ${seconds(build.adapterMs)}`;
  return `ok  total ${seconds(build.totalMs)} (framework ${seconds(build.frameworkMs)}${adapter}), peak RSS ${Math.round(build.peakTreeRssBytes / MIB)} MiB`;
}

/**
 * One field a line, and one element a line where a field is a list, so that a build is a line to
 * search and compare rather than two hundred. It is JSON all the same, for whatever reads it.
 */
function laidOut(record: object): string {
  const fields = Object.entries(record)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => {
      const list = Array.isArray(value) && value.length > 0 ? (value as unknown[]) : undefined;
      const written =
        list === undefined
          ? JSON.stringify(value)
          : `[\n${list.map((element) => `    ${JSON.stringify(element)}`).join(',\n')}\n  ]`;
      return `  ${JSON.stringify(name)}: ${written}`;
    });
  return `{\n${fields.join(',\n')}\n}\n`;
}

async function writeJson(file: string, value: object): Promise<void> {
  const temporary = `${file}.tmp`;
  await writeFile(temporary, laidOut(value));
  await rename(temporary, file);
}

function timestamp(): string {
  return new Date()
    .toISOString()
    .replaceAll(/[-:]/gu, '')
    .replace(/\.\d+Z$/u, 'Z');
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      ...COMMON_OPTIONS,
      out: { type: 'string' },
      routes: { type: 'string' },
      rounds: { type: 'string', default: String(DEFAULT_ROUNDS) },
      scenarios: { type: 'string', default: SCENARIOS.join(',') },
      'include-mismatched': { type: 'boolean', default: false },
      'preflight-only': { type: 'boolean', default: false },
      'no-browser': { type: 'boolean', default: false },
    },
  });
  const options = commonOptions(values);
  const profile = values.routes;
  if (
    profile !== undefined &&
    ((profile !== 'static' && profile !== 'ssr') ||
      options.fixtures.length !== 1 ||
      options.fixtures[0] !== 'core')
  ) {
    throw new Error('--routes requires static or ssr and --fixtures core');
  }
  const extra = profile ? ({ routes: { profile, count: ROUTE_COUNT } } as const) : {};
  const rounds = values['preflight-only'] ? 0 : Number(values.rounds);
  if (!Number.isInteger(rounds) || rounds < 0) {
    throw new Error(`--rounds takes a whole number, not ${values.rounds}`);
  }
  const scenarios = values.scenarios.split(',').map((scenario) => scenario.trim()) as Scenario[];
  for (const scenario of scenarios) {
    if (!SCENARIOS.includes(scenario)) {
      throw new Error(`no scenario named ${scenario}; there are ${SCENARIOS.join(', ')}`);
    }
  }
  const outDir = path.resolve(values.out ?? path.join(BENCH_ROOT, 'results', timestamp()));
  const logDir = path.join(outDir, 'logs');
  await mkdir(logDir, { recursive: true });

  const prepared = await readPrepared(options.workDir);
  const appOf = (fixture: FixtureName, target: Target): PreparedApp => {
    const app = prepared.apps.find(
      (candidate) => candidate.fixture === fixture && candidate.target === target.name,
    );
    if (app === undefined) {
      throw new Error(`${fixture}/${target.name} is not prepared: run src/prepare.ts for it first`);
    }
    return app;
  };
  for (const fixture of options.fixtures) {
    for (const target of options.targets) {
      const app = appOf(fixture, target);
      if (fixture === 'core') await prepareRoutes(app.appDir, profile);
    }
  }

  const preflight: RunRecord[] = [];
  const runs: RunRecord[] = [];
  const excluded: { fixture: FixtureName; target: Target['name']; reason: string }[] = [];
  const startedAt = new Date().toISOString();
  const targets = await Promise.all(
    options.targets.map((target) => describeTarget(target, options.fixtures)),
  );
  const environment = describeEnvironment();
  const snapshot = (finishedAt: string | null): Results => ({
    schemaVersion: RESULTS_SCHEMA_VERSION,
    startedAt,
    finishedAt,
    environment,
    settings: {
      ...extra,
      rounds,
      scenarios,
      fixtures: options.fixtures,
      targets: options.targets.map((target) => target.name),
      includeMismatched: values['include-mismatched'],
      order:
        'per round: each fixture, each scenario, every target once; the first target advances by one each round',
      rssSampleIntervalMs: 25,
    },
    targets,
    apps: prepared.apps.filter(
      (app) =>
        options.fixtures.includes(app.fixture) &&
        options.targets.some((target) => target.name === app.target),
    ),
    preflight,
    runs,
    excluded,
  });
  const save = (finishedAt: string | null = null): Promise<void> =>
    writeJson(path.join(outDir, 'results.json'), snapshot(finishedAt));

  stopOnSignals();

  // Whether each application directory holds a build that a later scenario may build on.
  const built = new Map<string, boolean>();
  const key = (fixture: FixtureName, target: Target): string => `${fixture}/${target.name}`;

  process.stdout.write(`results: ${outDir}\n\npreflight: one clean build of each, fully probed\n`);
  let sequence = 0;
  for (const fixture of options.fixtures) {
    for (const target of options.targets) {
      sequence += 1;
      const record = await runCase({
        ...extra,
        id: `preflight-${fixture}-${target.name}`,
        fixture,
        target,
        scenario: 'clean',
        round: 0,
        sequence,
        appDir: appOf(fixture, target).appDir,
        logDir,
        editToken: INITIAL_EDIT_TOKEN,
        previousBuildOk: false,
        keepPassingChecks: true,
        browser: !values['no-browser'],
      });
      preflight.push(record);
      built.set(key(fixture, target), record.build !== null);
      process.stdout.write(`  ${fixture} / ${target.name}: ${describeRun(record)}\n`);
      for (const feature of record.verification?.features ?? []) {
        const verdict = feature.skipped === undefined ? (feature.ok ? 'pass' : 'FAIL') : 'skip';
        process.stdout.write(`      ${verdict}  ${feature.feature}\n`);
      }
      if (record.status !== 'ok') {
        excluded.push({
          fixture,
          target: target.name,
          reason: `${record.status}: ${record.failure ?? ''}`,
        });
      }
      await save();
    }
  }

  const eligible = (fixture: FixtureName, target: Target): boolean =>
    values['include-mismatched'] ||
    !excluded.some((entry) => entry.fixture === fixture && entry.target === target.name);
  const total =
    rounds *
    scenarios.length *
    options.fixtures.reduce(
      (count, fixture) =>
        count + options.targets.filter((target) => eligible(fixture, target)).length,
      0,
    );
  let done = 0;
  if (rounds > 0) {
    process.stdout.write(`\ntimed runs: ${total}\n`);
  }
  for (let round = 1; round <= rounds; round += 1) {
    for (const fixture of options.fixtures) {
      const inRound = options.targets.filter((target) => eligible(fixture, target));
      const shift = (round - 1) % Math.max(inRound.length, 1);
      const order = [...inRound.slice(shift), ...inRound.slice(0, shift)];
      for (const scenario of scenarios) {
        for (const target of order) {
          sequence += 1;
          done += 1;
          const { appDir } = appOf(fixture, target);
          let editToken = INITIAL_EDIT_TOKEN;
          if (scenario === 'cached') {
            editToken = await readEditToken(appDir);
          } else if (scenario === 'edit') {
            editToken = `bench-edit-r${round}-${randomBytes(4).toString('hex')}`;
          }
          const record = await runCase({
            ...extra,
            id: `r${round}-${fixture}-${scenario}-${target.name}`,
            fixture,
            target,
            scenario,
            round,
            sequence,
            appDir,
            logDir,
            editToken,
            previousBuildOk: built.get(key(fixture, target)) === true,
            keepPassingChecks: false,
            browser: false,
          });
          runs.push(record);
          if (record.status !== 'precondition-failed') {
            built.set(key(fixture, target), record.build !== null);
          }
          process.stdout.write(
            `[${done}/${total}] round ${round} ${fixture} ${scenario} ${target.name}: ${describeRun(record)}\n`,
          );
          await save();
        }
      }
    }
  }
  await save(new Date().toISOString());
  await writeReport(outDir);
  process.stdout.write(`\nwrote ${outDir}/results.json, summary.json and summary.md\n`);
  const failed = runs.filter((record) => record.status !== 'ok').length;
  if (failed > 0) {
    process.stdout.write(`${failed} timed runs failed and are not counted; see summary.md\n`);
  }
}

if (import.meta.main) {
  await main();
}
