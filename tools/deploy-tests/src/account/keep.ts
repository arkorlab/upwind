import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { listedSuites } from '../results.ts';
import { ADAPTER_ENV, adapterName } from './adapter.ts';
import { readRecords } from './records.ts';
import type { AccountShard } from './summary.ts';

/**
 * Keeps, beside a shard's results (`keep-results.ts`), what they do not say: which adapter it was
 * of, which suites' applications were never served and what stopped them, which were split across
 * Functions (`record.ts`), and what the relay did on the account (`relay.ts`). Written as
 * `account.json` in `--output`, which already holds the suites the shard listed.
 *
 *   ADAPTER_TEST_ADAPTER=… node src/account/keep.ts --output <dir> --records <dir> --report <file>
 */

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

const listing = readFileSync(path.join(output, 'expected-tests.txt'), 'utf8');
const suites = new Set(listedSuites(listing));
const { deployments, stopped, split } = readRecords(records, suites);
const shard: AccountShard = {
  adapter: adapterName(),
  deployments,
  stopped,
  split,
  relay: existsSync(report)
    ? (JSON.parse(readFileSync(report, 'utf8')) as AccountShard['relay'])
    : undefined,
};
writeFileSync(path.join(output, 'account.json'), `${JSON.stringify(shard, undefined, 2)}\n`);
console.log(
  `keep: ${ADAPTER_ENV}=${shard.adapter}: ${String(deployments)} deployment(s), ${String(Object.keys(stopped).length)} suite(s) with an application that was never served`,
);
