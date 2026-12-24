import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { CASES, caseOf, writeCase } from './cases.ts';
import { differenceOf, type Snapshot, snapshotOf } from './snapshot.ts';

const USAGE = `agent-eval list
agent-eval setup <case> <directory> [--no-install]
agent-eval snapshot <directory> <file>
agent-eval compare <directory> <file>`;

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    allowNegative: true,
    options: { install: { type: 'boolean', default: true } },
  });
  const [command, first, second] = positionals;
  if (command === 'list') {
    console.log(CASES.map((each) => each.id).join('\n'));
  } else if (command === 'setup' && first !== undefined && second !== undefined) {
    await writeCase(caseOf(first), second, { install: values.install });
  } else if (command === 'snapshot' && first !== undefined && second !== undefined) {
    await writeFile(second, `${JSON.stringify(await snapshotOf(first), undefined, 2)}\n`);
  } else if (command === 'compare' && first !== undefined && second !== undefined) {
    const before = JSON.parse(await readFile(second, 'utf8')) as Snapshot;
    const difference = differenceOf(before, await snapshotOf(first));
    console.log(JSON.stringify(difference, undefined, 2));
    const { added, changed, removed } = difference;
    process.exitCode = added.length + changed.length + removed.length > 0 ? 1 : 0;
  } else {
    console.error(USAGE);
    process.exitCode = 2;
  }
}

await main();
