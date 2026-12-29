import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { generatedPages, RECORDS_ROOT } from './generated-pages.ts';

/**
 * Writes what is made from the current record: `RESULTS.md` and `RESULTS.ja.md` beside the records, and
 * the block of each page that names the counts. `test/records.test.ts` holds the pages to it.
 *
 *   node tools/deploy-tests/src/write-results.ts && pnpm format:write
 */
const root = path.join(RECORDS_ROOT, '..', '..');
for (const [file, content] of generatedPages()) {
  writeFileSync(path.join(root, file), content);
}
