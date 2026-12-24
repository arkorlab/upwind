import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { listedSuites } from '../results.ts';
import { ADAPTER_ENV, adapterName } from './adapter.ts';
import type { AccountShard, Stopped } from './summary.ts';

/**
 * Keeps, beside a shard's results (`keep-results.ts`), what they do not say: which adapter it was
 * of, which suites' applications were never served and what stopped them (`record.ts`), and what
 * the relay did on the account (`relay.ts`). Written as `account.json` in `--output`, which already
 * holds the suites the shard listed.
 *
 *   ADAPTER_TEST_ADAPTER=… node src/account/keep.ts --output <dir> --records <dir> --report <file>
 *
 * The records were written by the suite's user, among the applications' own code, so each is taken
 * for what it could be: a plain file, small, of a suite this shard listed and a stage there is.
 */

const MAX_RECORD_BYTES = 4096;

const { values } = parseArgs({
  options: {
    output: { type: 'string' },
    records: { type: 'string' },
    report: { type: 'string' },
  },
});
const { output, records, report } = values;
if (output === undefined || records === undefined || report === undefined) {
  throw new Error('keep: --output, --records and --report are all required');
}

function recordIn(file: string): { readonly suite?: unknown; readonly stage?: unknown } {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > MAX_RECORD_BYTES) {
    return {};
  }
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return typeof value === 'object' && value !== null ? value : {};
  } catch {
    return {};
  }
}

const listing = readFileSync(path.join(output, 'expected-tests.txt'), 'utf8');
const suites = new Set(listedSuites(listing));
const stopped: Record<string, Stopped> = {};
let deployments = 0;
const names = existsSync(records) ? readdirSync(records) : [];
for (const name of names) {
  const { suite, stage } = recordIn(path.join(records, name));
  if (typeof suite === 'string' && suites.has(suite)) {
    deployments += 1;
    // An application that was not built is the reason of a suite whose next one was not deployed.
    if (stage === 'build' || (stage === 'deploy' && stopped[suite] === undefined)) {
      stopped[suite] = stage;
    }
  }
}
const shard: AccountShard = {
  adapter: adapterName(),
  deployments,
  stopped,
  relay: existsSync(report)
    ? (JSON.parse(readFileSync(report, 'utf8')) as AccountShard['relay'])
    : undefined,
};
writeFileSync(path.join(output, 'account.json'), `${JSON.stringify(shard, undefined, 2)}\n`);
console.log(
  `keep: ${ADAPTER_ENV}=${shard.adapter}: ${String(deployments)} deployment(s), ${String(Object.keys(stopped).length)} suite(s) with an application that was never served`,
);
