/**
 * Times a clean build of each application again, phase by phase, with the published benchmark's own
 * commands, environment, cleaning and trace reader, and nothing patched: a phase inside a tool is the
 * time between two lines it prints itself.
 *
 *   node phases.mjs <work dir> <fixture> <rounds> <out.json> [target,…]
 *
 * `<work dir>/<fixture>/<target>` has to be installed. The first round warms the machine up and is
 * recorded as round 0, not counted. The target that goes first moves along by one each round.
 */
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const BENCH = '../../../build-comparison/src';
const { TARGETS } = await import(`${BENCH}/targets/index.ts`);
const { commandEnv, readyTemporaryDir, removeAll, resolveCommand } = await import(
  `${BENCH}/lib/workspace.ts`
);
const { readNextBuildTrace } = await import(`${BENCH}/lib/next-trace.ts`);

const [workDir, fixture, rounds, out, only] = process.argv.slice(2);
const targets = TARGETS.filter(
  (target) => only === undefined || only.split(',').includes(target.name),
);

function run(appDir, step) {
  const [file, ...args] = resolveCommand(appDir, step.command);
  return new Promise((resolve) => {
    const lines = [];
    const startedAtMs = Date.now();
    const started = performance.now();
    const child = spawn(file, args, {
      cwd: appDir,
      env: { ...commandEnv(appDir), ...step.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [child.stdout, child.stderr]) {
      let rest = '';
      stream.setEncoding('utf8').on('data', (chunk) => {
        const at = performance.now() - started;
        const parts = (rest + chunk).split('\n');
        rest = parts.pop();
        for (const text of parts)
          if (text.trim() !== '') lines.push([Math.round(at), text.trim().slice(0, 160)]);
      });
    }
    child.on('close', (code) =>
      resolve({
        name: step.name,
        code,
        wallMs: performance.now() - started,
        startedAtMs,
        endedAtMs: Date.now(),
        lines,
      }),
    );
  });
}
const at = (step, pattern) => step.lines.find(([, text]) => pattern.test(text))?.[0];

/** The parts of a build, in milliseconds; they add up to the wall time. */
async function split(target, appDir, steps) {
  const [build, dryRun] = steps;
  if (target.name === 'vinext') {
    const marks = [/^\[1\/5\]/u, /^\[2\/5\]/u, /^\[3\/5\]/u, /^\[4\/5\]/u, /^\[5\/5\]/u];
    const [first, second, third, fourth, fifth] = marks.map((mark) => at(build, mark));
    const prerender = at(build, /^Pre-rendering/u); // absent where vinext's prerendering is off
    return {
      start: first,
      analyse: third - first,
      'build rsc': fourth - third,
      'build client': fifth - fourth,
      'build ssr': (prerender ?? build.wallMs) - fifth,
      'prerender and exit': prerender === undefined ? 0 : build.wallMs - prerender,
    };
  }
  const trace = await readNextBuildTrace(appDir, build);
  const adapterMs = trace.adapterMs ?? 0;
  if (target.name !== 'opennext') {
    return {
      'next build': trace.nextBuildMs - adapterMs,
      adapter: adapterMs,
      'CLI start and exit': build.wallMs - trace.nextBuildMs,
    };
  }
  const bundling = at(build, /OpenNext — Generating bundle/u);
  const server = at(build, /^Building server function/u);
  const patched = at(build, /^Applying code patches/u);
  const worker = at(build, /Bundling the OpenNext server/u);
  return {
    'before next build': bundling - trace.nextBuildMs,
    'next build': trace.nextBuildMs,
    'middleware, assets, cache': server - bundling,
    'server function: copy, patch, bundle': worker - server,
    'of which code patches (as printed)':
      patched === undefined
        ? undefined
        : Number(
            /([\d.]+)s/u.exec(
              build.lines.find(([, text]) => /^Applying code patches/u.test(text))[1],
            )?.[1],
          ) * 1000,
    'Worker bundle and exit': build.wallMs - worker,
    'wrangler deploy --dry-run': dryRun.wallMs,
  };
}

const records = [];
for (let round = 0; round <= Number(rounds); round += 1) {
  for (let turn = 0; turn < targets.length; turn += 1) {
    const target = targets[(round + turn) % targets.length];
    const appDir = path.join(workDir, fixture, target.name);
    await removeAll(appDir, target.clean);
    await readyTemporaryDir(appDir, { empty: true });
    const loadAverage = os.loadavg()[0];
    const steps = [];
    for (const step of target.build) steps.push(await run(appDir, step));
    const failed = steps.find((step) => step.code !== 0);
    const totalMs = steps.reduce((sum, step) => sum + step.wallMs, 0);
    const phases = failed
      ? undefined
      : await split(target, appDir, steps).catch((error) => ({ error: String(error) }));
    records.push({
      round,
      turn,
      target: target.name,
      loadAverage,
      ok: failed === undefined,
      totalMs,
      steps: steps.map(({ name, wallMs, code, startedAtMs, lines }) => ({
        name,
        wallMs,
        code,
        startedAtMs,
        lines,
      })),
      phases,
    });
    console.log(
      `${fixture} round ${round} ${target.name} ${failed ? 'FAILED' : (totalMs / 1000).toFixed(2)} s, load ${loadAverage.toFixed(1)}`,
    );
    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(
      out,
      JSON.stringify(
        {
          fixture,
          machine: {
            cpu: os.cpus()[0].model,
            cpus: os.cpus().length,
            kernel: os.release(),
            node: process.version,
            nodeOptions: process.env.NODE_OPTIONS,
          },
          records,
        },
        undefined,
        1,
      ),
    );
  }
}

const median = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  const middle = sorted.length / 2;
  return sorted.length % 2 === 1
    ? sorted[Math.floor(middle)]
    : (sorted[middle - 1] + sorted[middle]) / 2;
};
const show = (list) =>
  `median ${(median(list) / 1000).toFixed(2)} s, min ${(Math.min(...list) / 1000).toFixed(2)}, max ${(Math.max(...list) / 1000).toFixed(2)}, spread ${(((Math.max(...list) - Math.min(...list)) / median(list)) * 100).toFixed(0)}%`;
for (const target of targets) {
  const counted = records.filter(
    (record) => record.target === target.name && record.round > 0 && record.ok,
  );
  if (counted.length === 0) continue;
  console.log(
    `\n${target.name} (${counted.length} builds): ${show(counted.map((record) => record.totalMs))}`,
  );
  for (const name of Object.keys(counted[0].phases)) {
    const values = counted
      .map((record) => record.phases[name])
      .filter((value) => Number.isFinite(value));
    if (values.length > 0) console.log(`  ${name}: ${show(values)}`);
  }
}
