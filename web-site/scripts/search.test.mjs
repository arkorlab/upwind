import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { search } from '../src/lib/docs/search.ts';
import { compileDocsPage, docsFile } from './docs/compile.mjs';

/*
 * What a reader types into the documentation's search, and the page they were after: the search is a
 * scan with a few rules said as data (`src/lib/docs/search.ts`), and these are the cases the rules
 * are for. Run over the real pages, in both languages, so that a renamed page or heading fails here.
 */

const CONTENT = path.join(import.meta.dirname, '../src/content/docs');
const SITE_URL = 'https://www.stayingupwind.com';

async function walk(directory) {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await walk(file)));
    } else if (entry.name.endsWith('.md')) {
      found.push(file);
    }
  }
  return found;
}

const indexes = { en: { pages: [] }, ja: { pages: [] } };
await Promise.all(
  (await walk(CONTENT)).map(async (file) => {
    const relative = path.relative(CONTENT, file).split(path.sep).join('/');
    const { slug, locale, pageUrl, markdownUrl, original } = docsFile(relative, SITE_URL);
    const page = await compileDocsPage(await readFile(file, 'utf8'), {
      file: relative,
      siteUrl: SITE_URL,
      pageUrl,
      markdownUrl,
      locale,
      englishSource:
        locale === 'ja' ? await readFile(path.join(CONTENT, original), 'utf8') : undefined,
    });
    indexes[locale].pages.push({
      slug,
      title: page.frontmatter.title,
      description: page.frontmatter.description,
      group: '',
      sections: page.sections,
    });
  }),
);

const top = (locale, query, count = 3) =>
  search(indexes[locale], query)
    .slice(0, count)
    .map(({ slug }) => slug);

/** Each query, in each language it is asked in, has the page in its first three results. */
function finds(page, queries) {
  for (const [locale, query] of queries) {
    assert.ok(
      top(locale, query).includes(page),
      `${locale} "${query}" should find ${page}; found ${top(locale, query).join(', ') || 'nothing'}`,
    );
  }
}

test('a question about cost finds the pages that answer it', () => {
  for (const page of ['resources/faq', 'resources/common-questions']) {
    finds(page, [
      ['en', 'pricing'],
      ['en', 'free tier'],
      ['ja', '料金'],
      ['ja', '無料枠'],
    ]);
  }
  assert.equal(top('en', 'Workers Logs pricing', 1)[0], 'develop/observability');
});

test('a way in from another host finds its guide, in either language', () => {
  finds('deploy/vercel', [
    ['ja', 'Vercel 併用'],
    ['en', 'migration from vercel'],
    ['ja', 'Vercelを残す'],
  ]);
  finds('get-started/from-opennext', [
    ['en', 'OpenNext'],
    ['ja', 'オープンネクスト'],
  ]);
  finds('deploy/cache-components', [
    ['en', 'Cache Components'],
    ['ja', 'キャッシュコンポーネント'],
  ]);
  finds('get-started/client-projects', [
    ['en', 'agency'],
    ['ja', '受託'],
  ]);
  finds('resources/comparison', [
    ['en', 'vinext'],
    ['ja', '比較'],
  ]);
});

test('a short name is a word, not the inside of one', () => {
  for (const locale of ['en', 'ja']) {
    for (const result of search(indexes[locale], 'AWS')) {
      const page = indexes[locale].pages.find(({ slug }) => slug === result.slug);
      const section = page.sections.find(({ id }) => id === result.id);
      const text = `${page.title} ${page.description} ${section.heading} ${section.text}`;
      assert.ok(
        result.slug === 'deploy/node' || /(?<![a-z0-9])aws(?![a-z0-9])/iu.test(text),
        `${locale} "AWS" found ${result.slug}#${result.id}, which does not say it`,
      );
    }
    assert.equal(top(locale, 'AWS', 1)[0], 'deploy/node');
  }
  finds('storage/kv', [['en', 'KV']]);
  finds('storage/blob', [['en', 'R2']]);
  finds('storage/database', [['en', 'D1']]);
});

test('what was found before is still found', () => {
  finds('deploy/deployments', [['en', 'rollback']]);
  finds('reference/cli', [['en', 'migrate --dry-run']]);
  finds('concepts/nextjs-support', [['en', 'Next.js 16.2']]);
  finds('concepts/requests', [['en', 'next/image']]);
  finds('develop/websockets', [['en', 'websocket']]);
});

test('the first results are different pages', () => {
  for (const [locale, query] of [
    ['en', 'vercel'],
    ['ja', 'デプロイ'],
    ['en', 'cache'],
  ]) {
    const pages = top(locale, query, 5);
    assert.equal(new Set(pages).size, pages.length, `${locale} "${query}": ${pages.join(', ')}`);
  }
});

test('a technical use of "client" is not taken for a question about agency work', () => {
  finds('get-started/client-projects', [['en', 'client project']]);
  for (const [locale, query] of [
    ['en', 'client-side navigation'],
    ['ja', 'クライアントサイド'],
  ]) {
    assert.notEqual(
      top(locale, query)[0],
      'get-started/client-projects',
      `${locale} "${query}" should not lead with the page for agencies`,
    );
  }
});
