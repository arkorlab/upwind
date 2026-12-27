#!/usr/bin/env node
/** Medians of each stage of the prototype's samples: `node bench/stages.ts results/file.json`. */
import { readFileSync } from 'node:fs';

import type { Sample } from './hmr.ts';

const median = (values: number[]) =>
  values.sort((a, b) => a - b)[Math.floor(values.length / 2)]?.toFixed(1) ?? '-';
for (const file of process.argv.slice(2)) {
  const { samples, target, link, summary } = JSON.parse(readFileSync(file, 'utf8')) as {
    samples: Sample[];
    target: string;
    link: string;
    summary: Record<string, unknown>;
  };
  console.log(`${file} ${target} ${link}`);
  console.log(
    'scenario         seen  sent  acked  apply  first-message  request  answered  dom  visible',
  );
  for (const name of Object.keys(summary)) {
    const mine = samples.filter((s) => s.scenario === name && s.ok);
    const of = (read: (s: Sample) => number | undefined) =>
      median(mine.flatMap((s) => read(s) ?? []));
    console.log(
      name.padEnd(16),
      [
        of((s) => s.stages.seen),
        of((s) => s.stages.sent),
        of((s) => s.stages.acked),
        of((s) => s.stages.apply),
        of((s) => s.stages.firstMessage),
        of((s) => s.stages.requests[0]?.from),
        of((s) => s.stages.requests[0]?.to),
        of((s) => s.domMs),
        of((s) => s.visibleMs),
      ].join('  '),
    );
  }
}
