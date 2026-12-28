import { appendFileSync } from 'node:fs';

import { planOf } from './plan.ts';

/**
 * Writes what a dispatch asked for as the outputs the rest of the workflow reads (`plan.ts`), in its
 * first job, which holds no credential; it fails, before anything expensive, where that is no run.
 *
 *   ADAPTER=… NEXTJS_REF=… TESTS=… SHARDS=… ONLY=… PARALLEL=… FUNCTION_LIMIT=… REF=… \
 *     node src/account/write-plan.ts
 */

const { matrix, total, parallel, budget, jobBudget, nextjs, tests, functionLimit } = planOf(
  process.env,
);
const output = {
  matrix: JSON.stringify(matrix),
  total,
  parallel,
  budget,
  'job-budget': jobBudget,
  nextjs,
  tests,
  'function-limit': functionLimit,
  // eslint-disable-next-line unicorn/prefer-temporal -- the suite runs on Node.js 24, which has none.
  'started-at': new Date().toISOString(),
};
const lines = Object.entries(output).map(([name, value]) => `${name}=${String(value)}\n`);
const file = process.env['GITHUB_OUTPUT'];
if (file === undefined || file === '') {
  process.stdout.write(lines.join(''));
} else {
  appendFileSync(file, lines.join(''));
}
console.log(
  `${String(matrix.include.length)} job(s), ${String(parallel)} at a time, each with ${String(jobBudget)} requests to the API in five minutes`,
);
