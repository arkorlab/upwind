import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * How far an application got, written by the deploy hook as it ends:
 *
 *   node src/account/record.ts <build|deploy|served>
 *
 * A suite whose application was never served fails every one of its cases, and its result says so
 * and not why. This is what tells a build an adapter does not take from a deployment that failed:
 * the suite's path and the stage it stopped in, and nothing of what was said.
 */

const [stage] = process.argv.slice(2);
const directory = process.env['ADAPTER_TEST_RECORDS_DIR'];
const suite = /test\/[\w@.[\]()/-]+\.test\.[jt]sx?/u.exec(
  process.env['JEST_SUITE_NAME'] ?? '',
)?.[0];

if (directory !== undefined && directory !== '' && suite !== undefined && stage !== undefined) {
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, `${randomUUID()}.json`), JSON.stringify({ suite, stage }));
}
