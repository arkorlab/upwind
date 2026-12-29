import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { readRecords, type StoredRecord } from './records.ts';
import { type Language, publishedBlock, resultsPage } from './results-text.ts';

const REPOSITORY = fileURLToPath(new URL('../../..', import.meta.url));
export const RECORDS_ROOT = path.join(REPOSITORY, 'benchmarks', 'deployment-tests');

/** The pages of the documentation that give the counts, in one block of theirs and nowhere else. */
const PAGES: readonly (readonly [file: string, language: Language])[] = [
  ['web-site/src/content/docs/resources/comparison.md', 'en'],
  ['web-site/src/content/docs/ja/resources/comparison.md', 'ja'],
];

export function allRecords(): StoredRecord[] {
  return readRecords(path.join(RECORDS_ROOT, 'records'));
}

/** What stands in a page from the head of `countsTable` to the line that links the report. */
function blockOf(page: string): string | undefined {
  const lines = page.split('\n');
  const from = lines.findIndex((line) => /^\| (?:Of [\d,]+ cases|[\d,]+ 件の結果) /u.test(line));
  const length = lines.slice(from).findIndex((line) => line.includes('deployment-tests/RESULTS'));
  return from === -1 || length === -1 ? undefined : lines.slice(from, from + length + 1).join('\n');
}

export function withoutBlock(page: string): string {
  return page.replace(blockOf(page) ?? '', '');
}

function currentRecord(): StoredRecord {
  const current = allRecords().filter(({ status }) => status === 'current');
  const [record] = current;
  if (record === undefined || current.length > 1) {
    throw new Error(`there are ${String(current.length)} current records, and not one`);
  }
  return record;
}

/** Every page made from the current record, by its path from the repository, as it should be. */
export function generatedPages(): Map<string, string> {
  const record = currentRecord();
  const pages = new Map([
    ['benchmarks/deployment-tests/RESULTS.ja.md', resultsPage(record, 'ja')],
    ['benchmarks/deployment-tests/RESULTS.md', resultsPage(record, 'en')],
  ]);
  for (const [file, language] of PAGES) {
    const page = readFileSync(path.join(REPOSITORY, file), 'utf8');
    const block = blockOf(page);
    if (block === undefined) {
      throw new Error(`${file} has no block of counts to write over`);
    }
    pages.set(
      file,
      page.replace(block, () => publishedBlock(record, language)),
    );
  }
  return pages;
}
