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
/** `deploy:1/16:e2e:test/e2e/….test.ts`, as the harness names what a shard is running. */
const running = process.env['JEST_SUITE_NAME'] ?? '';
const suite = /\.test\.[jt]sx?$/u.test(running)
  ? running.slice(running.indexOf('test/'))
  : undefined;

if (directory !== undefined && directory !== '' && suite !== undefined && stage !== undefined) {
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, `${randomUUID()}.json`), JSON.stringify({ suite, stage }));
}
