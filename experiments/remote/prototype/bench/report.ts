#!/usr/bin/env node
/**
 * Writes one self-contained page to explore the results with: `node bench/report.ts [out.html]`.
 *
 * It draws what is in results/ and nothing else. A chart without data is left out.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Sample } from './hmr.ts';

const results = join(import.meta.dirname, '..', 'results');
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const files = (directory: string) =>
  existsSync(join(results, directory))
    ? readdirSync(join(results, directory))
        .filter((name) => name.endsWith('.json'))
        .sort()
    : [];

const runs = ['lab', 'gcp'].flatMap((where) =>
  files(where).map((name) => {
    const run = read(join(results, where, name));
    const rtt = /rtt_ms=([\d.]+)/.exec(run.link)?.[1];
    const [mbps, loss, jitter] = (/mbps_loss_jitter=(.+)/.exec(run.link)?.[1] ?? '').split(' ');
    const times: Record<string, number[]> = {};
    for (const { scenario, visibleMs } of run.samples as Sample[]) {
      if (visibleMs !== undefined) (times[scenario] ??= []).push(Math.round(visibleMs * 10) / 10);
    }
    return {
      name: name.replace('.json', ''),
      simulated: where === 'lab',
      target: run.target,
      rtt: where === 'lab' ? Number(rtt) : (run.roundTripMs?.p50 ?? null),
      mbps: Number(mbps ?? 0),
      loss: Number(loss ?? 0),
      jitter: Number(jitter ?? 0),
      client: `${run.client.cpu}, ${run.client.platform} ${run.client.arch}`,
      summary: run.summary,
      times,
    };
  }),
);
/** Written by `bench/worktrees.ts` from the runs of ../workloads. */
const worktrees = existsSync(join(results, 'worktrees.json'))
  ? read(join(results, 'worktrees.json'))
  : [];

const page = readFileSync(join(import.meta.dirname, 'report.html'), 'utf8');
const data = JSON.stringify({ runs, worktrees }).replaceAll('<', '\\u003c');
const out = process.argv[2] ?? join(results, 'report.html');
writeFileSync(
  out,
  page.replace('/*DATA*/ {}', () => data),
);
console.log(`${out}: ${runs.length} runs, ${(data.length / 1024).toFixed(0)} KiB of data`);
