/**
 * Builds several checkouts of an application, so many at a time, each after an edit of its own: what
 * `agents.ts` measures, as one process with everything it started below it.
 *
 *   node src/at-once.ts '{"checkouts":["/a","/b"],"atOnce":2,"builds":1,"withoutUpwind":false,"logs":"/out"}'
 *
 * Prints a line of JSON for each build that ended.
 */
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, renameSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { edit } from './before.ts';
import { buildCommand } from './measure.ts';

export interface Work {
  /** Where each change is made. The edit is of the route at the checkout's place in the list. */
  readonly checkouts: readonly string[];
  readonly atOnce: number;
  /** How many times each change is edited and built. */
  readonly builds: number;
  /** Whether they are built by Next.js alone, as an application without Upwind is. */
  readonly withoutUpwind: boolean;
  /** The directory the builds' output goes to. */
  readonly logs: string;
}

/** A build that ended. */
export interface Ended {
  readonly checkout: string;
  /** Which of the change's builds it is, from 0: only that one found nothing in the checkout. */
  readonly build: number;
  /** What the edit before it wrote into the route. */
  readonly edited: string;
  readonly ms: number;
  readonly exitCode: number | null;
}

/** Where a build writes the code it made: a deployment, or what Next.js alone runs its server from. */
function codeOf({ withoutUpwind }: Work): string {
  return withoutUpwind ? path.join('.next', 'server') : '.arkor';
}

/** What a build of a checkout wrote: the last of them where it was written, the others beside it. */
export function outputOf(work: Work, checkout: string, build: number): string {
  return path.join(checkout, build === work.builds - 1 ? codeOf(work) : `.built-${String(build)}`);
}

async function buildOf(work: Work, checkout: string, build: number): Promise<Ended> {
  // Moved out of the way of the build that would write over it, to be looked into (`faultsOf`) once
  // nothing is measured any more.
  const written = path.join(checkout, codeOf(work));
  if (build > 0 && existsSync(written)) renameSync(written, outputOf(work, checkout, build - 1));
  const edited = edit(checkout, work.checkouts.indexOf(checkout));
  const started = performance.now();
  const log = createWriteStream(path.join(work.logs, `${path.basename(checkout)}-${build}.log`));
  const { promise, resolve, reject } = Promise.withResolvers<number | null>();
  const { command, env } = buildCommand(checkout, 'turbopack', work.withoutUpwind);
  const [program = '', ...args] = command;
  const child = spawn(program, args, {
    cwd: checkout,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
  });
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  child.on('error', reject);
  child.on('close', resolve);
  const exitCode = await promise;
  log.end();
  return { checkout, build, edited, ms: Math.round(performance.now() - started), exitCode };
}

/** Builds the checkouts that are waiting, one after another; `atOnce` of these run side by side. */
async function buildNext(work: Work, waiting: string[]): Promise<void> {
  for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
    for (let build = 0; build < work.builds; build += 1) {
      process.stdout.write(`${JSON.stringify(await buildOf(work, next, build))}\n`);
    }
  }
}

if (import.meta.main) {
  const work = JSON.parse(process.argv[2] ?? '') as Work;
  const waiting = [...work.checkouts];
  await Promise.all(Array.from({ length: work.atOnce }, () => buildNext(work, waiting)));
}
