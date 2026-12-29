import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { recordOf } from './comparison-record.ts';

/**
 * Makes the files of a record from the log of a `compare` run's report job:
 *
 *   gh api repos/<owner>/<repo>/actions/jobs/<id>/logs > report.log
 *   node src/record-comparison.ts --log report.log --output <dir>
 *
 * `comparison.json` has the counts, and `cases.txt` a line for each case some target failed and each
 * that is not compared. Any other case that ran passed everywhere.
 */
const { values } = parseArgs({ options: { log: { type: 'string' }, output: { type: 'string' } } });
if (values.log === undefined || values.output === undefined) {
  throw new Error('record-comparison: --log and --output are both required');
}
const { comparison, listing } = recordOf(readFileSync(values.log, 'utf8'));
mkdirSync(values.output, { recursive: true });
writeFileSync(
  path.join(values.output, 'comparison.json'),
  `${JSON.stringify(comparison, undefined, 2)}\n`,
);
writeFileSync(path.join(values.output, 'cases.txt'), `${listing}\n`);
