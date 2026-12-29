import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { deserialize, serialize } from 'node:v8';

import { asRepository, checkoutsFor, faultsOf, type MeasuredChanges } from '../src/agents.ts';
import { appFiles, type AppOptions, DEFAULTS, routesOf } from '../src/app.ts';
import { type Ended, outputOf, type Work } from '../src/at-once.ts';
import { beforeOf, edit, prepare } from '../src/before.ts';
import { HANDED_FILE, readOptions, writeApp } from '../src/generate.ts';
import { adapterWork, buildCommand, builtBy, outcomeOf } from '../src/measure.ts';
import { appOptions, serverModules } from '../src/options.ts';
import { enlarge } from '../src/saved.ts';
import { type Measured, rows, rowsOfChanges, spread } from '../src/table.ts';
import { runWatched, type WatchedCommand } from '../src/watched.ts';

const SMALL: AppOptions = {
  ...DEFAULTS,
  routes: 2,
  handlers: 1,
  pages: 3,
  pageRoutes: 2,
  routeModules: 3,
  sharedModules: 4,
  sharedPerRoute: 2,
  moduleKib: 4,
};
const MIB = 1024 ** 2;

/** Runs one of the commands to its end. */
function runCommand(name: 'measure' | 'replay' | 'saved', ...args: string[]) {
  const file = path.join(import.meta.dirname, '../src', `${name}.ts`);
  return spawnSync(process.execPath, [file, ...args], { encoding: 'utf8', timeout: 20_000 });
}

let directory: string;

before(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'upwind-large-app-'));
});

after(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe('the generated application', () => {
  it('is the same for the same options, and another for another seed', () => {
    const written = [...appFiles(SMALL)];
    assert.deepEqual([...appFiles(SMALL)], written);
    assert.notDeepEqual([...appFiles({ ...SMALL, seed: 2 })], written);
  });

  it('answers through the modules of each route, which Node.js runs as they are', async () => {
    const app = path.join(directory, 'app');
    await writeApp(app, SMALL);
    await writeFile(path.join(app, 'package.json'), '{"type":"module"}\n');
    const answers = await Promise.all(
      routesOf(SMALL).answering.map(async ({ name }) => {
        const file = pathToFileURL(path.join(app, 'lib', name, 'answer.js'));
        const { answer } = (await import(file.href)) as { answer: (n: number) => number };
        return answer(7);
      }),
    );
    assert.equal(new Set(answers).size, 3);
    assert.ok(answers.every((answer) => Number.isSafeInteger(answer) && answer >= 0));
    assert.deepEqual(await readOptions(app), SMALL);
  });

  it('is written over one of its own, and not over a project', async () => {
    const own = path.join(directory, 'own');
    await writeApp(own, { ...SMALL, routes: 3 });
    await writeApp(own, SMALL);
    assert.deepEqual(await readOptions(own), SMALL);
    assert.ok(!(await readdir(path.join(own, 'app'))).includes('r0002'));

    // One with its pages in `src/app`, and a `lib` as the generator writes one.
    const project = path.join(directory, 'project');
    await mkdir(path.join(project, 'lib'), { recursive: true });
    await writeFile(path.join(project, 'lib', 'db.ts'), 'export {};\n');
    await assert.rejects(writeApp(project, SMALL), /is not empty and has no large-app\.json/u);
    assert.deepEqual(await readdir(project, { recursive: true }), ['lib', 'lib/db.ts']);
  });

  it('has the routes and pages asked for', () => {
    const { answering, prerendered } = routesOf(SMALL);
    assert.deepEqual(answering, [
      { name: 'r0000', kind: 'page' },
      { name: 'r0001', kind: 'page' },
      { name: 'h0000', kind: 'handler' },
    ]);
    assert.deepEqual(prerendered, ['s0000/0', 's0000/1', 's0001/0']);
  });
});

describe('the options of a command line', () => {
  it('divide the size asked for among the modules', () => {
    const options = appOptions({ routes: '10', 'route-modules': '4', 'server-mib': '64' });
    assert.equal(serverModules(options), 40);
    // 64 MiB of code is some 100 of source, minified.
    assert.equal(options.moduleKib, 2560);
    // Modules of the pool that no route imports are in no bundle, and have no share of it.
    const unused = appOptions({ routes: '10', 'shared-modules': '50', 'server-mib': '64' });
    assert.equal(unused.moduleKib, 2560);
  });

  it('refuse what they cannot mean', () => {
    assert.throws(() => appOptions({ routes: 'many' }), /--routes takes a whole number from 0/u);
    assert.throws(() => appOptions({ 'module-kib': '0' }), /takes a whole number from 1/u);
    assert.throws(() => appOptions({ density: 'thick' }), /--density is one of dense/u);
    assert.throws(() => appOptions({ triggers: 'sharp' }), /--triggers takes og/u);
    assert.throws(
      () => appOptions({ 'server-mib': '10', 'module-kib': '32' }),
      /leave out --module-kib/u,
    );
  });
});

describe('a build watched to its end', () => {
  const watch = (script: string, limits: Partial<WatchedCommand> = {}) =>
    runWatched({
      command: [process.execPath, '-e', script],
      appDir: directory,
      env: process.env,
      logFile: path.join(directory, 'build.log'),
      samplesFile: path.join(directory, 'samples.jsonl'),
      timeoutMs: 30_000,
      stopAboveBytes: 1024 * MIB,
      ...limits,
    });

  it('has the time and the memory of each phase, and is judged by how it ended', async () => {
    const run = await watch(`
      console.log('✓ Compiled successfully in 1s');
      setTimeout(() => {
        console.log('  Running onBuildComplete from upwind');
        const held = Buffer.alloc(${200 * MIB}, 1);
        setTimeout(() => {
          console.error('the app server bundle is 128.4 MiB, over the 64.0 MiB limit');
          process.exit(held.length > 0 ? 1 : 0);
        }, 300);
      }, 300);
    `);
    assert.deepEqual(Object.keys(run.phaseMs), ['compile', 'pages', 'adapter']);
    assert.ok((run.phaseMs.adapter ?? 0) >= 250);
    assert.ok(
      (run.phasePeak.adapter?.rssBytes ?? 0) - (run.phasePeak.pages?.rssBytes ?? 0) > 150 * MIB,
    );
    const log = await readFile(path.join(directory, 'build.log'), 'utf8');
    assert.equal(outcomeOf(run, log), 'refused: over the size limit');
  });

  it('has the processor time of every process it waited for, and of each phase', async () => {
    // A busy machine may give a process only a fraction of the wall time it waits.
    const spin =
      'const start = process.cpuUsage(); while (process.cpuUsage(start).user < 400_000);';
    const run = await watch(`
      console.log('  Running onBuildComplete from upwind');
      setTimeout(() => {
        require('node:child_process').execFileSync(process.execPath, ['-e', '${spin}']);
        ${spin}
      }, 200);
    `);
    assert.ok(run.cpuMs >= 700, `${String(run.cpuMs)} ms of two processes that spun for 400 each`);
    assert.ok((run.phaseCpuMs.adapter ?? 0) >= 700);
    assert.ok((run.phaseCpuMs.compile ?? 0) < 400);
  });

  it('is refused where no split brings the application within the limit, and not for saying it splits', () => {
    const failed = { exitCode: 1, signal: null, stopped: undefined };
    const said =
      'with every route in it, the app server bundle would be 69.2 MiB, over the 64.0 MiB limit. ';
    assert.equal(outcomeOf(failed, `${said}Building 4 app Functions instead`), 'failed');
    for (const reason of [
      '/report does not fit in a Worker. With what every Worker of this application carries, ',
      '3 of the 40 routes do not fit in a Worker. ',
      'the routes of this application do not fit in 32 Workers of 64.0 MiB, ',
      'no split of the routes brings this application within the 64.0 MiB limit: ',
    ]) {
      assert.equal(outcomeOf(failed, said + reason), 'refused: over the size limit');
    }
  });

  it('is ended where it holds more than it may, which is no result of the build', async () => {
    const run = await watch(
      `const held = Buffer.alloc(${300 * MIB}, 1); setTimeout(() => held.length, 20_000);`,
      { stopAboveBytes: 200 * MIB },
    );
    assert.equal(run.stopped, 'memory-safeguard');
    assert.equal(outcomeOf(run, ''), 'stopped by this harness');
  });

  it('is not counted twice while a program it starts is still a copy of it', async () => {
    // A subshell is a copy of its shell for as long as it lasts, as a build is of itself between the
    // fork and the program it forks for.
    await watch('', {
      command: [
        'sh',
        '-c',
        `held=$(head -c ${String(40 * MIB)} /dev/zero | tr '\\0' a); (sleep 0.4; :); echo "\${#held}"`,
      ],
    });
    const samples = (await readFile(path.join(directory, 'samples.jsonl'), 'utf8'))
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line) as { processes: [number, number, number][] });
    const holders = samples.map(
      ({ processes }) => processes.filter(([, rssBytes]) => rssBytes > 30 * MIB).length,
    );
    assert.equal(Math.max(...holders), 1);
  });

  it('is not watched where its command could not be started', async () => {
    await assert.rejects(watch('', { command: [path.join(directory, 'nowhere')] }), /ENOENT/u);
    const samples = path.join(directory, 'samples.jsonl');
    const written = await readFile(samples, 'utf8');
    await setTimeout(300);
    assert.equal(await readFile(samples, 'utf8'), written);
  });

  it('is told apart from one that ran out of memory by itself', () => {
    const failed = { exitCode: 134, signal: null, stopped: undefined };
    assert.equal(
      outcomeOf(failed, 'FATAL ERROR: Reached heap limit … JavaScript heap out of memory'),
      'out of memory',
    );
    assert.equal(outcomeOf({ ...failed, exitCode: 0 }, ''), 'built');
    assert.equal(outcomeOf({ ...failed, exitCode: 1 }, 'TypeError'), 'failed');
  });
});

describe('the command of a build', () => {
  it('is the one a project runs: of Upwind, or of Next.js with the adapter named', async () => {
    const app = path.join(directory, 'commands');
    const adapter = path.join(app, 'node_modules', '@stayingupwind', 'adapter');
    await mkdir(path.join(adapter, 'dist'), { recursive: true });
    await writeFile(path.join(adapter, 'package.json'), '{"version":"0.9.0"}');
    const bin = (name: string): string => path.join(app, 'node_modules', '.bin', name);
    assert.deepEqual(buildCommand(app, 'turbopack'), {
      command: [bin('upwind'), 'build'],
      env: {},
    });
    const webpack = buildCommand(app, 'webpack');
    assert.deepEqual(webpack.command, [bin('next'), 'build', '--webpack']);
    assert.match(webpack.env['NEXT_ADAPTER_PATH'] ?? '', /adapter[/\\]dist[/\\]index\.js$/u);
    assert.throws(() => buildCommand(app, 'rspack'), /turbopack or webpack, not rspack$/u);
  });

  it('is of Next.js alone, and names no adapter, for an application without Upwind', () => {
    const next = path.join('/app', 'node_modules', '.bin', 'next');
    assert.deepEqual(buildCommand('/app', 'turbopack', true), {
      command: [next, 'build'],
      env: { NEXT_ADAPTER_PATH: '' },
    });
    assert.deepEqual(buildCommand('/app', 'webpack', true).command, [next, 'build', '--webpack']);
  });

  it('is told what the adapter made, and nothing of it for one without Upwind', async () => {
    const app = path.join(directory, 'made');
    const size = { uncompressedBytes: 7 };
    await mkdir(path.join(app, '.arkor'), { recursive: true });
    const record = JSON.stringify({ app: { size }, edge: {} });
    await writeFile(path.join(app, '.arkor', 'dependencies.json'), record);
    const watched = { bundledBytes: { 'app-app.cjs': 7 } };
    assert.deepEqual(adapterWork(app, watched, false), { ...watched, functions: { app: size } });
    // As it is after a build with Upwind, whose output is still there.
    assert.deepEqual(adapterWork(app, watched, true), { bundledBytes: {}, functions: {} });
  });
});

describe('a measurement', () => {
  it('takes nothing away from a project that was not generated', async () => {
    const project = path.join(directory, 'measured');
    const database = path.join(project, '.upwind', 'database');
    await mkdir(path.dirname(database), { recursive: true });
    await writeFile(database, 'rows');
    const { status, stderr } = runCommand('measure', project, '--out', `${project}-results`);
    assert.equal(status, 1);
    assert.match(stderr, /has no large-app\.json: it is not an application generate\.ts wrote/u);
    assert.equal(await readFile(database, 'utf8'), 'rows');
  });
});

describe('what a build finds of the one before it', () => {
  /** A generated application that was built, with what each builder left. */
  async function built(name: string): Promise<string> {
    const app = path.join(directory, name);
    await writeApp(app, { ...SMALL, routes: 1, handlers: 0, pages: 0 });
    const left = [
      '.next/server/app/page.js',
      '.next/cache/turbopack/v16.5.3/CURRENT',
      '.next/cache/upwind/files/entry',
      '.next/cache/.tsbuildinfo',
      '.next/cache/.rscinfo',
      '.next/cache/fetch-cache/answer',
      '.arkor/output.json',
    ];
    for (const file of left) {
      await mkdir(path.dirname(path.join(app, file)), { recursive: true });
      await writeFile(path.join(app, file), file);
    }
    return app;
  }
  const files = async (app: string): Promise<string[]> => {
    const all = await readdir(app, { recursive: true, withFileTypes: true });
    return all
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(app, path.join(entry.parentPath, entry.name)))
      .filter((file) => file.startsWith('.'))
      .toSorted();
  };
  const page = (app: string): Promise<string> =>
    readFile(path.join(app, 'app', 'r0000', 'page.js'), 'utf8');

  it('is nothing, or all of it, or what a CI job restores', async () => {
    const app = await built('found');
    const all = await files(app);
    const asWritten = await page(app);
    prepare(app, 'build');
    assert.deepEqual(await files(app), all);
    assert.equal(await page(app), asWritten);

    prepare(app, 'edit');
    assert.deepEqual(await files(app), all);
    const edited = await page(app);
    assert.match(edited, /<main data-edited="\d+-0" data-route="r0000"/u);

    await setTimeout(2);
    prepare(app, 'restore');
    assert.deepEqual(await files(app), [
      '.next/cache/.tsbuildinfo',
      '.next/cache/turbopack/v16.5.3/CURRENT',
      '.next/cache/upwind/files/entry',
    ]);
    assert.notEqual(await page(app), edited);
    assert.equal((await page(app)).match(/data-edited/gu)?.length, 1);

    prepare(app, 'nothing');
    assert.deepEqual(await files(app), []);
  });

  it('has one edit in a page, whichever version of this harness made the one before', async () => {
    const app = await built('edited-before');
    const file = path.join(app, 'app', 'r0000', 'page.js');
    // As it was written before a checkout's place was in it.
    await writeFile(file, (await page(app)).replace('<main', '<main data-edited="1700000000000"'));

    prepare(app, 'edit');
    assert.equal((await page(app)).match(/data-edited/gu)?.length, 1);
    assert.match(await page(app), /<main data-edited="\d+-0" data-route="r0000"/u);
  });

  it('is an edit of something else, which every route answers as before', async () => {
    const app = path.join(directory, 'edited');
    await writeApp(app, { ...SMALL, routes: 1, handlers: 1, pages: 0 });
    await mkdir(path.join(app, '.next', 'cache'), { recursive: true });
    const mixes = async (at: number): Promise<number> => {
      const file = pathToFileURL(path.join(app, 'lib', 'core.js'));
      file.searchParams.set('at', String(at));
      const { mix } = (await import(file.href)) as { mix: (a: number, b: number) => number };
      return mix(7, 11);
    };
    const before = await mixes(0);
    const edits = [
      ['edit-handler', 'app/api/h0000/route.js', /edited: \d+/gu],
      ['edit-shared', 'lib/core.js', /b === -\d+/gu],
      ['edit-config', 'next.config.mjs', /EDITED_AT: '\d+'/gu],
    ] as const;
    for (const [after, file, mark] of edits) {
      prepare(app, after);
      const once = await readFile(path.join(app, file), 'utf8');
      prepare(app, after);
      const twice = await readFile(path.join(app, file), 'utf8');
      assert.equal(once.match(mark)?.length, 1);
      assert.equal(twice.match(mark)?.length, 1);
      assert.notEqual(twice, once);
    }
    assert.equal(await mixes(1), before);
    assert.throws(() => {
      prepare(app, 'edit-shared', true);
    }, /--saved runs the adapter alone/u);
  });

  it('is made without touching the results, wherever in the application they are kept', async () => {
    const app = await built('found-by-measuring');
    const results = path.join(app, 'restored', 'results.jsonl');
    await mkdir(path.dirname(results));
    await writeFile(results, 'the runs so far');
    prepare(app, 'restore');
    assert.equal(await readFile(results, 'utf8'), 'the runs so far');
    const left = await readdir(app);
    assert.deepEqual(
      left.filter((name) => name.startsWith('restored')),
      ['restored'],
    );
  });

  it('is the build that was kept, less what the adapter left, where the adapter runs alone', async () => {
    const app = await built('kept');
    prepare(app, 'nothing', true);
    assert.deepEqual(await files(app), [
      '.next/cache/.rscinfo',
      '.next/cache/.tsbuildinfo',
      '.next/cache/fetch-cache/answer',
      '.next/cache/turbopack/v16.5.3/CURRENT',
      '.next/server/app/page.js',
    ]);
    assert.throws(() => {
      prepare(app, 'edit', true);
    }, /--saved runs the adapter alone/u);
  });

  it('is refused where no build came before', async () => {
    const app = path.join(directory, 'new');
    await writeApp(app, SMALL);
    assert.throws(() => {
      prepare(app, 'edit');
    }, /has no build to come after/u);
    assert.throws(
      () => beforeOf('lunch'),
      /--after takes nothing, build, edit, .+, restore, and was given lunch/u,
    );
  });
});

/** A run of several changes that took so long. */
function changesIn(
  seconds: number,
  seeded: boolean,
  faults: readonly string[] = [],
): MeasuredChanges {
  return {
    label: 'main',
    seeded,
    changes: 4,
    atOnce: 2,
    builds: 1,
    app: SMALL,
    installed: { upwind: { version: '0.9.0', dist: '66e2' } },
    faults,
    wallMs: seconds * 1000,
    cpuMs: seconds * 4000,
    diskBytes: 100 * MIB,
    peak: { rssBytes: 1000 * MIB, anonBytes: 0, heldBytes: 900 * MIB, processRssBytes: 0 },
    each: [{ ms: seconds * 400 }, { ms: seconds * 600 }],
  } as unknown as MeasuredChanges;
}

describe('changes built at once', () => {
  /** Stands in for `upwind build`: what it builds is the source, and it says how many ran with it. */
  const UPWIND = `#!/usr/bin/env node
const fs = require('node:fs');
fs.appendFileSync('../running', '+');
setTimeout(() => {
  const line = fs.readFileSync('../running', 'utf8');
  console.log('at once: ' + (line.split('+').length - line.split('-').length));
  fs.appendFileSync('../running', '-');
  if (fs.existsSync('fails')) process.exit(1);
  const written = process.argv[1].endsWith('next') ? '.next/server' : '.arkor';
  fs.rmSync(written, { recursive: true, force: true });
  fs.cpSync('app', written + '/blobs', { recursive: true });
}, 300);
`;
  async function changes(name: string, count: number): Promise<Work> {
    const checkouts = Array.from({ length: count }, (_, at) =>
      path.join(directory, name, `change-${String(at)}`),
    );
    for (const checkout of checkouts) {
      await writeApp(checkout, { ...SMALL, routes: count });
      const bin = path.join(checkout, 'node_modules', '.bin');
      await mkdir(bin, { recursive: true });
      for (const program of ['upwind', 'next']) {
        await writeFile(path.join(bin, program), UPWIND, { mode: 0o755 });
      }
    }
    const logs = path.join(directory, name);
    return { checkouts, atOnce: 2, builds: 2, withoutUpwind: false, logs };
  }
  function build(work: Work): Ended[] {
    const program = path.join(import.meta.dirname, '..', 'src', 'at-once.ts');
    const { stdout } = spawnSync(process.execPath, [program, JSON.stringify(work)], {
      encoding: 'utf8',
    });
    const lines = stdout.trimEnd().split('\n');
    return lines.map((line) => JSON.parse(line) as Ended);
  }

  it('are each edited and built as often as asked, and so many at a time', async () => {
    const work = await changes('at-once', 3);
    const builds = build(work);
    assert.deepEqual(
      builds.map((each) => `${path.basename(each.checkout)} ${String(each.build)}`).toSorted(),
      ['change-0 0', 'change-0 1', 'change-1 0', 'change-1 1', 'change-2 0', 'change-2 1'],
    );
    assert.equal(new Set(builds.map(({ edited }) => edited)).size, builds.length);
    assert.deepEqual(faultsOf(work, builds), []);
    const logs = await Promise.all(
      builds.map((each) =>
        readFile(
          path.join(work.logs, `${path.basename(each.checkout)}-${String(each.build)}.log`),
          'utf8',
        ),
      ),
    );
    assert.equal(logs.toSorted().at(-1), 'at once: 2\n');
    // Each its own route: what one of them built holds no edit of another's.
    const own = builds.findLast(({ checkout }) => checkout === work.checkouts[1]);
    const page = path.join(work.checkouts[1] ?? '', 'app', 'r0001', 'page.js');
    assert.ok((await readFile(page, 'utf8')).includes(`data-edited="${String(own?.edited)}"`));
  });

  it('are edited each in a way of its own, however close together', async (test) => {
    const app = path.join(directory, 'close-together');
    await writeApp(app, { ...SMALL, routes: 2 });
    test.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
    const edits = [edit(app, 0), edit(app, 1), edit(app, 0), edit(app, 1)];
    assert.equal(new Set(edits).size, edits.length);
  });

  it('are at fault where a build failed, is missing, or is not of its own source', async () => {
    const work = await changes('at-fault', 2);
    const [first = '', second = ''] = work.checkouts;
    await writeFile(path.join(second, 'fails'), '');
    const builds = build(work);
    assert.deepEqual(faultsOf(work, builds), ['change-1 #0 failed', 'change-1 #1 failed']);
    const ended = builds.filter(({ checkout }) => checkout === first);
    assert.deepEqual(faultsOf(work, ended), ['2 of 4 builds ended']);
    const alone = { ...work, checkouts: [first] };
    assert.deepEqual(faultsOf(alone, ended), []);
    // In the first build, which the second has written over since: an edit that was made elsewhere.
    const page = path.join(outputOf(alone, first, 0), 'blobs', 'r0000', 'page.js');
    await writeFile(page, `${await readFile(page, 'utf8')}<main data-edited="1700000000000-7">`);
    const stray = 'change-0 #0 is not what its source said (1700000000000-7)';
    assert.deepEqual(faultsOf(alone, ended), [stray]);
    const other = edit(first, 1);
    assert.deepEqual(faultsOf(alone, ended), [
      `change-0 #0 is not what its source said (${other}, 1700000000000-7)`,
      `change-0 #1 is not what its source said (${other})`,
    ]);
  });

  it('are built by Next.js alone where they are to be, and looked into the same', async () => {
    const work: Work = { ...(await changes('alone', 1)), withoutUpwind: true };
    const [checkout = ''] = work.checkouts;
    const builds = build(work);
    assert.equal(builds.length, 2);
    assert.deepEqual(faultsOf(work, builds), []);
    assert.deepEqual(await readdir(path.join(checkout, '.next')), ['server']);
    await writeFile(
      path.join(outputOf(work, checkout, 0), 'page.js'),
      'data-edited="1700000000000-7"',
    );
    const stray = 'change-0 #0 is not what its source said (1700000000000-7)';
    assert.deepEqual(faultsOf(work, builds), [stray]);
  });

  it('are made in places of their own, with a route of its own for each', async () => {
    const app = path.join(directory, 'places');
    await writeApp(app, { ...SMALL, routes: 2 });
    assert.deepEqual(checkoutsFor(app, 2), [`${app}-change-0`, `${app}-change-1`]);
    assert.throws(() => checkoutsFor(app, 3), /3 changes edit a route each, and .+ has 2$/u);
    await mkdir(`${app}-change-1`);
    await writeFile(path.join(`${app}-change-1`, 'unfinished'), 'work of somebody else');
    assert.throws(() => checkoutsFor(app, 2), /places-change-1: there already/u);
    assert.deepEqual(await readdir(`${app}-change-1`), ['unfinished']);
  });

  it('start from a repository that has Next.js take the cache of another checkout, or not', async () => {
    const app = path.join(directory, 'repository');
    await writeApp(app, SMALL);
    const config = path.join(app, 'next.config.mjs');
    const asWritten = await readFile(config, 'utf8');
    const seeds = async (): Promise<boolean | undefined> => {
      const file = pathToFileURL(config);
      file.searchParams.set('at', String(performance.now()));
      const { default: loaded } = (await import(file.href)) as {
        default: { experimental?: { turbopackSeedCacheFromWorktree?: boolean } };
      };
      return loaded.experimental?.turbopackSeedCacheFromWorktree;
    };
    asRepository(app, true);
    asRepository(app, true);
    assert.equal(await seeds(), true);
    asRepository(app, false);
    assert.equal(await readFile(config, 'utf8'), asWritten);
    const { stdout } = spawnSync('git', ['status', '--porcelain'], { cwd: app, encoding: 'utf8' });
    assert.equal(stdout, '');
  });

  it('have a table of their own', () => {
    const row = (from: string, ...cells: readonly string[]): string[] => [
      ...['main', from, '4', '2', '1'],
      ...cells,
    ];
    const runs = [changesIn(10, false), changesIn(4, true, ['change-0 #0 failed'])];
    assert.deepEqual(rowsOfChanges(runs), [
      row('nothing', '10.0', '5.0 (4.0–6.0)', '40.0', '900', '1000', '100', 'built (1)'),
      row(
        'another checkout',
        '4.0',
        '2.0 (1.6–2.4)',
        '16.0',
        '900',
        '1000',
        '100',
        'change-0 #0 failed (1)',
      ),
    ]);
  });

  it('are told from those without Upwind, and not by which release of this measured them', () => {
    const older = changesIn(10, false);
    const newer = { ...older, withoutUpwind: false };
    const table = rowsOfChanges([older, newer, { ...older, withoutUpwind: true }]);
    assert.deepEqual(
      table.map((row) => [row[0], row.at(-1)]),
      [
        ['main', 'built (2)'],
        ['main (without Upwind)', 'built (1)'],
      ],
    );
  });
});

describe('the table of what was measured', () => {
  const run = (label: string, mib: number, outcome = 'built'): Measured => ({
    label,
    installed: { upwind: { version: '0.9.0', dist: '66e2' } },
    bundler: 'turbopack',
    outcome,
    app: { routes: 40, handlers: 2, pages: 20 },
    server: { bytes: 13 * MIB },
    bundledBytes: {},
    peak: {
      rssBytes: mib * MIB,
      anonBytes: 0,
      heldBytes: (mib - 200) * MIB,
      processRssBytes: 0,
    },
    phasePeak: { adapter: { rssBytes: (mib - 100) * MIB, anonBytes: 0, processRssBytes: 0 } },
    phaseMs: { adapter: 4100 },
    wallMs: 14_400,
    phaseCpuMs: { adapter: 6200 },
    cpuMs: 40_200,
  });

  it('has a row for each version of each application, and how far apart its runs were', () => {
    const stopped = {
      ...run('0.7.0', 900, 'stopped by this harness'),
      phasePeak: {},
      phaseMs: {},
      phaseCpuMs: {},
    };
    const alone = { ...run('main', 700), saved: true };
    const split = { ...alone, splitMib: '40', after: 'build' as const };
    const edited = { ...run('main', 500), after: 'restore' as const };
    const uncounted = {
      ...run('0.8.0', 1800),
      cpuMs: undefined,
      phaseCpuMs: undefined,
      peak: { rssBytes: 1800 * MIB, anonBytes: 0, processRssBytes: 0 },
    };
    const plain = { ...stopped, label: 'next', outcome: 'built', withoutUpwind: true };
    const measured = [
      run('0.9.0', 1800),
      run('main', 1000),
      run('0.9.0', 1900),
      stopped,
      alone,
      split,
      edited,
      uncounted,
      plain,
    ];
    assert.deepEqual(rows(measured), [
      [
        '0.9.0',
        'turbopack',
        '42',
        '20',
        '13',
        '1650 (1600–1700)',
        '1850 (1800–1900)',
        '1750 (1700–1800)',
        '4.1 (4.1–4.1)',
        '14.4 (14.4–14.4)',
        '6.2 (6.2–6.2)',
        '40.2 (40.2–40.2)',
        'built (2)',
      ],
      [
        'main',
        'turbopack',
        '42',
        '20',
        '13',
        '800',
        '1000',
        '900',
        '4.1',
        '14.4',
        '6.2',
        '40.2',
        'built (1)',
      ],
      [
        '0.7.0',
        'turbopack',
        '42',
        '20',
        '13',
        '700',
        '900',
        '-',
        '-',
        '14.4',
        '-',
        '40.2',
        'stopped by this harness (1)',
      ],
      [
        'main',
        'turbopack (adapter alone)',
        '42',
        '20',
        '13',
        '500',
        '700',
        '600',
        '4.1',
        '14.4',
        '6.2',
        '40.2',
        'built (1)',
      ],
      [
        'main',
        'turbopack (adapter alone, split at 40 MiB, nothing changed)',
        '42',
        '20',
        '13',
        '500',
        '700',
        '600',
        '4.1',
        '14.4',
        '6.2',
        '40.2',
        'built (1)',
      ],
      [
        'main',
        'turbopack (a page edited, CI cache)',
        '42',
        '20',
        '13',
        '300',
        '500',
        '400',
        '4.1',
        '14.4',
        '6.2',
        '40.2',
        'built (1)',
      ],
      [
        '0.8.0',
        'turbopack',
        '42',
        '20',
        '13',
        '-',
        '1800',
        '1700',
        '4.1',
        '14.4',
        '-',
        '-',
        'built (1)',
      ],
      [
        'next',
        'turbopack (without Upwind)',
        '42',
        '20',
        '13',
        '700',
        '900',
        '-',
        '-',
        '14.4',
        '-',
        '40.2',
        'built (1)',
      ],
    ]);
  });

  it('stands apart from that of several changes, where both were measured', async () => {
    const results = await mkdtemp(path.join(tmpdir(), 'upwind-large-app-tables-'));
    after(() => rm(results, { recursive: true, force: true }));
    await writeFile(path.join(results, 'results.jsonl'), `${JSON.stringify(run('main', 700))}\n`);
    await writeFile(path.join(results, 'agents.jsonl'), `${JSON.stringify(changesIn(9, true))}\n`);
    const program = path.join(import.meta.dirname, '..', 'src', 'table.ts');
    const { stdout } = spawnSync(process.execPath, [program, results], { encoding: 'utf8' });
    const tables = stdout.split('\n\n').map((table) => table.trimEnd().split('\n').length);
    // Each its headings, the line under them and a row.
    assert.deepEqual(tables, [3, 3]);
  });

  it('has two rows for two builds that were called the same', () => {
    const rebuilt = {
      ...run('main', 1200),
      installed: { upwind: { version: '0.9.0', dist: 'a0c1' } },
    };
    const table = rows([run('main', 1000), rebuilt, run('main', 1000)]);
    assert.deepEqual(
      table.map((row) => row[6]),
      ['1000 (1000–1000)', '1200'],
    );
  });

  it('takes the middle of the runs, and not their mean', () => {
    assert.equal(spread([9, 1, 2], 0), '2 (1–9)');
    assert.equal(spread([], 0), '-');
  });
});

describe('a saved build', () => {
  const PAGE = 'chunks/ssr/app_r0000_page.js';

  /** One route, as Next.js and `saved.ts save` leave it. */
  async function saved(name: string) {
    const app = path.join(directory, name);
    const server = path.join(app, '.next', 'server');
    const files = {
      [PAGE]: 'module.exports=[7,e=>{e.v("r0000")}];\n',
      'chunks/ssr/shared.js': 'module.exports=[8,e=>{e.v(8)}];\n',
      'app/r0000/page.js': 'require("../../chunks/ssr/app_r0000_page.js")\n',
      'app-paths-manifest.json': '{"/r0000/page":"app/r0000/page.js"}',
      '../app-path-routes-manifest.json': '{"/r0000/page":"/r0000"}',
      '../../large-app.json': JSON.stringify({ ...DEFAULTS, routes: 1 }),
    };
    for (const [file, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(server, file)), { recursive: true });
      await writeFile(path.join(server, file), text);
    }
    const handed = {
      projectDir: app,
      outputs: { appPages: [{ pathname: '/r0000', filePath: `${server}/app/r0000/page.js` }] },
    };
    await writeFile(path.join(app, HANDED_FILE), serialize(handed));
    return { app, server, files, handed };
  }

  it('is made larger by routes of its own under other names', async () => {
    const { app, server, files, handed } = await saved('saved');
    const out = path.join(directory, 'enlarged');
    assert.equal(enlarge(app, out, 3), 3);

    const larger = path.join(out, '.next', 'server');
    const made = deserialize(await readFile(path.join(out, HANDED_FILE))) as typeof handed;
    assert.equal(made.projectDir, out);
    assert.deepEqual(
      made.outputs.appPages.map(({ filePath }) => path.relative(larger, filePath)),
      ['app/r0000/page.js', 'app/k1r0000/page.js', 'app/k2r0000/page.js'],
    );
    const chunk = await readFile(path.join(larger, 'chunks/ssr/app_k2r0000_page.js'), 'utf8');
    assert.match(
      chunk,
      /^module\.exports=\[7,e=>\{e\.v\("r0000"\)\},9\d{8},\(e\)=>\{e\.v\(\d+\)\}\];$/mu,
    );
    assert.deepEqual(
      JSON.parse(await readFile(path.join(larger, 'app-paths-manifest.json'), 'utf8')),
      {
        '/r0000/page': 'app/r0000/page.js',
        '/k1r0000/page': 'app/k1r0000/page.js',
        '/k2r0000/page': 'app/k2r0000/page.js',
      },
    );
    assert.equal((await readOptions(out)).routes, 3);
    // The build it came from is as it was.
    assert.equal((await readOptions(app)).routes, 1);
    assert.equal(
      await readFile(path.join(server, 'app-paths-manifest.json'), 'utf8'),
      files['app-paths-manifest.json'],
    );
  });

  it("is made larger in a directory of any name, a route's and a quote in it", async () => {
    const { app, handed } = await saved('r0000 "own"');
    const out = path.join(directory, 'r0000 \\ "larger"');
    enlarge(app, out, 2);
    const made = deserialize(await readFile(path.join(out, HANDED_FILE))) as typeof handed;
    assert.deepEqual(made, {
      projectDir: out,
      outputs: {
        appPages: ['r0000', 'k1r0000'].map((name) => ({
          pathname: `/${name}`,
          filePath: `${out}/.next/server/app/${name}/page.js`,
        })),
      },
    });
  });

  it('is made larger by a number of routes, and once', async () => {
    const { app } = await saved('counted');
    const out = path.join(directory, 'counted-larger');
    for (const routes of [[], ['--routes', 'many'], ['--routes', 'Infinity']]) {
      const { status, stderr } = runCommand('saved', 'enlarge', app, out, ...routes);
      assert.equal(status, 1);
      assert.match(stderr, /--routes takes a whole number from 0/u);
    }
    // Which finds no directory that those left behind.
    enlarge(app, out, 2);
    const chunk = path.join(out, '.next', 'server', 'chunks/ssr/app_k1r0000_page.js');
    const written = await readFile(chunk, 'utf8');
    assert.throws(() => enlarge(out, `${out}-again`, 3), /was made larger already/u);
    assert.equal(await readFile(chunk, 'utf8'), written);
  });

  it('is not kept of a project that was not generated', async () => {
    const project = path.join(directory, 'somebodys');
    const built = path.join(project, '.next', 'BUILD_ID');
    await mkdir(path.dirname(built), { recursive: true });
    await writeFile(built, 'theirs');
    const { status, stderr } = runCommand('saved', 'save', project);
    assert.equal(status, 1);
    assert.match(stderr, /has no large-app\.json: it is not an application generate\.ts wrote/u);
    assert.equal(await readFile(built, 'utf8'), 'theirs');
  });

  it('is measured under the name of the bundler that made it', async () => {
    const { app, server } = await saved('bundled');
    assert.equal(builtBy(app), 'turbopack');
    await writeFile(path.join(server, 'webpack-runtime.js'), '');
    assert.equal(builtBy(app), 'webpack');
  });

  it('is not one to measure where making it larger did not end', async () => {
    const { app, server } = await saved('odd');
    await writeFile(path.join(server, PAGE), 'exports.page = 7;\n');
    const out = path.join(directory, 'unfinished');
    assert.throws(() => enlarge(app, out, 3), /does not end as Turbopack writes them/u);
    assert.deepEqual(await readdir(out), ['.next']);
    await assert.rejects(readOptions(out), /has no large-app\.json/u);
  });

  it('is not one to give an adapter in a copy of its application', async () => {
    const { app } = await saved('original');
    const copy = path.join(directory, 'copy');
    await cp(app, copy, { recursive: true });
    const database = path.join(copy, '.upwind', 'database');
    await mkdir(path.dirname(database));
    await writeFile(database, 'rows');
    for (const { status, stderr } of [
      runCommand('replay', copy, '--adapter', 'none'),
      runCommand('measure', copy, '--saved', '--out', `${copy}-results`),
    ]) {
      assert.equal(status, 1);
      assert.match(stderr, /copy holds a build of .*original: save one of its own/u);
    }
    assert.equal(await readFile(database, 'utf8'), 'rows');
  });

  it('goes with the build it was kept of', async () => {
    const { app } = await saved('again');
    await writeApp(app, SMALL);
    assert.ok(!(await readdir(app)).some((name) => name === HANDED_FILE || name === '.next'));
  });
});
