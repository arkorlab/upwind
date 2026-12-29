import { globSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { allRecords, generatedPages, withoutBlock } from '../src/generated-pages.ts';
import { faultsOf, figuresOf } from '../src/records.ts';

const REPOSITORY = fileURLToPath(new URL('../../..', import.meta.url));

/** What a reader or an agent is shown: the site, the READMEs on GitHub and npm, and the Agent Skill. */
const SHOWN = ['web-site/src', 'web-site/public', 'skills', 'README.md', 'README.ja.md'];
const TEXT = /\.(?:css|html|json|md|mdx|mjs|svg|ts|tsx|txt)$/u;

function shownFiles(): string[] {
  const below = (name: string): string[] => {
    const entries = readdirSync(path.join(REPOSITORY, name), {
      recursive: true,
      withFileTypes: true,
    });
    return entries
      .filter((entry) => entry.isFile() && TEXT.test(entry.name))
      .map((entry) => path.relative(REPOSITORY, path.join(entry.parentPath, entry.name)));
  };
  return [
    ...SHOWN.flatMap((name) => (TEXT.test(name) ? [name] : below(name))),
    ...globSync('packages/*/README*.md', { cwd: REPOSITORY }),
  ];
}

/** The formatter pads a table's cells, and nothing else tells what it wrote from what was generated. */
function unpadded(text: string): string {
  return text.replaceAll(/-{3,}/gu, '---').replaceAll(/ {2,}/gu, ' ').trim();
}

describe('the records of the comparisons', () => {
  it.each(allRecords().map((record) => [record.id, record] as const))('%s holds', (_, record) => {
    expect(faultsOf(record)).toStrictEqual([]);
    expect(record.runs.length).toBeGreaterThan(0);
    // One that no longer stands says why.
    expect(record.status === 'current' || record.notes.length > 0).toBe(true);
  });

  it.each([...generatedPages()])('%s is what the current record says', (file, content) => {
    const page = readFileSync(path.join(REPOSITORY, file), 'utf8');

    expect(unpadded(page), 'node tools/deploy-tests/src/write-results.ts').toBe(unpadded(content));
  });

  it('are the one place a count is published from', () => {
    const figures = new Set(allRecords().flatMap((record) => [...figuresOf(record)]));
    // A run of digits, with whatever would make it a part of something else.
    const written = /[\w.,#-]+/gu;
    const files = shownFiles();
    const found = files.flatMap((file) => {
      return withoutBlock(readFileSync(path.join(REPOSITORY, file), 'utf8'))
        .split('\n')
        .filter((line) => /deploy(?:ment|-mode)? tests?|OpenNext|vinext|テスト/iu.test(line))
        .flatMap((line) => line.match(written) ?? [])
        .map((figure) => figure.replace(/[.,]$/u, ''))
        .filter((figure) => figures.has(figure))
        .map((figure) => `${file}: ${figure}`);
    });

    expect(files).toContain(path.join('packages', 'upwind', 'README.md'));
    expect(files).toContain(path.join('web-site/src/content/docs/ja/resources/comparison.md'));
    expect(found).toStrictEqual([]);
  });
});
