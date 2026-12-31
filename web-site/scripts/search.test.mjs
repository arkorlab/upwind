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
const SITE_URL = 'https://upwind.surf';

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

test('a question about cost finds the page that answers it', () => {
  finds('resources/faq', [
    ['en', 'pricing'],
    ['en', 'free tier'],
    ['en', 'Workers Paid'],
    ['ja', '料金'],
    ['ja', '無料枠'],
    ['ja', '有料プラン'],
    ['ja', 'ブログに有料プランは必要ですか'],
    ['ja', 'ログインの料金'],
  ]);
  // A log's price is another question, whichever plan it names: its answer is with the logs.
  for (const [locale, query] of [
    ['en', 'Workers Logs pricing'],
    ['en', 'cost of logs'],
    ['en', 'Workers Paid logs'],
    ['ja', 'Workers Paid ログ'],
    ['ja', 'ログの料金'],
    ['ja', 'ライブログの料金'],
    ['ja', 'ログインジェストの料金'],
  ]) {
    const [first] = search(indexes[locale], query);
    assert.equal(
      `${first?.slug}#${first?.id}`,
      'develop/observability#turn-on-workers-logs',
      `${locale} "${query}"`,
    );
  }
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
  finds('get-started/from-vinext', [
    ['en', 'migrate from vinext'],
    ['en', 'vinext migration'],
    ['ja', 'vinextから移行'],
    ['ja', 'ヴィネクストから移行'],
  ]);
  finds('deploy/cache-components', [
    ['en', 'Cache Components'],
    ['ja', 'キャッシュコンポーネント'],
  ]);
  finds('get-started/client-projects', [
    ['en', 'agency'],
    ['ja', '受託'],
  ]);
  finds('deploy/hosting-providers', [
    ['en', 'hosting provider'],
    ['ja', 'ホスティング事業者'],
  ]);
  finds('resources/comparison', [
    ['en', 'vinext'],
    ['ja', '比較'],
  ]);
});

test('dev commands and pasted startup messages lead to the relevant checks', () => {
  const log = 'Applying modifyConfig from upwind';
  const warning =
    'Warning: Next.js ignored bun.lock in /home/dev because it would include your home directory (/home/dev).\n' +
    ' To use this directory, set `turbopack.root` in your Next.js config.';
  for (const locale of ['en', 'ja']) {
    const first = (query) => search(indexes[locale], query)[0]?.id;
    for (const query of [
      log,
      'upwind dev vs next dev',
      'how to open Next.js with upwind dev vs next dev',
      'next dev との違い',
    ]) {
      assert.equal(first(query), 'how-to-tell-upwind-is-running', query);
    }
    assert.equal(first('/_upwind'), '__upwind');
    finds('concepts/front-door', [[locale, '/__upwind/health']]);
    assert.equal(first(`${warning}\n${log}`), 'the-turbopackroot-warning');
    assert.equal(first('turbopack.root'), 'the-turbopackroot-warning');
    assert.equal(first('Next.js inferred your workspace root'), 'the-turbopackroot-warning');
    assert.equal(first('We detected multiple lockfiles'), 'the-turbopackroot-warning');
  }
});

test('comparing Next.js and Upwind explains which command to run', () => {
  for (const [locale, query] of [
    ['en', 'Upwind vs Next.js'],
    ['en', 'difference between next start and upwind preview'],
    ['ja', 'Next.jsとUpwindの違い'],
    ['ja', 'next build と upwind build の比較'],
  ]) {
    const [first] = search(indexes[locale], query);
    assert.equal(first?.id, 'what-changes-day-to-day', query);
  }
});

test('comparing adapters takes precedence over a mention of Next.js or next dev', () => {
  for (const [locale, query] of [
    ['en', 'compare vinext with next dev'],
    ['en', 'vinext or next dev'],
    ['ja', 'ヴィネクストと next dev の違い'],
    ['en', 'compare Upwind and OpenNext for Next.js'],
    ['en', 'upwind dev vs open next'],
    ['ja', 'Next.js で Upwind と OpenNext を比較'],
    ['ja', 'オープンネクストと next dev の違い'],
  ]) {
    assert.equal(top(locale, query, 1)[0], 'resources/comparison', query);
  }
  for (const [locale, query] of [
    ['en', 'migrate a Next.js app from OpenNext'],
    ['en', 'migrate from OpenNext config differences'],
    ['ja', 'OpenNextから移行するときの設定の違い'],
    ['ja', 'オープンネクストから移行'],
  ]) {
    assert.equal(top(locale, query, 1)[0], 'get-started/from-opennext', query);
  }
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
  finds('storage/external-databases', [
    ['en', 'PostgreSQL'],
    ['en', 'MySQL'],
    ['en', 'MongoDB'],
    ['en', 'Redis'],
    ['en', 'Hyperdrive'],
    ['ja', 'PostgreSQL'],
    ['ja', 'MySQL'],
    ['ja', 'MongoDB'],
    ['ja', 'Redis'],
  ]);
});

test('a package an app brings finds the page that says whether it runs', () => {
  finds('develop/npm-packages', [
    ['en', 'npm packages'],
    ['en', 'jsdom'],
    ['en', 'bcrypt'],
    ['en', 'sharp'],
    ['en', 'better-sqlite3'],
    ['en', 'PDF'],
    ['en', 'native addon'],
    ['en', 'ajv'],
    ['ja', 'npm パッケージ'],
    ['ja', 'ライブラリー'],
    ['ja', 'jsdom'],
    ['ja', 'bcrypt'],
    ['ja', 'sharp'],
    ['ja', 'PDF'],
    ['ja', 'ネイティブアドオン'],
  ]);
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

test('a word every object inherits is searched like any other', () => {
  // `constructor`, `toString` and `__proto__` are keys an object literal answers to without holding
  // them: looking a synonym up by them threw, and the throw took the page down with the dialog.
  for (const locale of ['en', 'ja']) {
    for (const query of [
      'constructor',
      'Durable Object constructor',
      'toString',
      '__proto__',
      'hasOwnProperty',
    ]) {
      assert.doesNotThrow(() => search(indexes[locale], query), `${locale}: ${query}`);
    }
    assert.ok(
      search(indexes[locale], 'constructor').some((result) => result.slug.startsWith('storage/')),
      `${locale}: constructor finds the storage pages that name it`,
    );
    // A word the list does hold still brings its synonyms.
    assert.ok(search(indexes[locale], locale === 'ja' ? '料金' : 'pricing').length > 0);
  }
});

test('a short name leads the ranking only where it is asked as a word', () => {
  assert.equal(search(indexes.en, 'aws')[0]?.slug, 'deploy/node');
  assert.equal(search(indexes.en, 'deploy to aws lambda')[0]?.slug, 'deploy/node');
  const draws = search(indexes.en, 'draws');
  assert.ok(draws.length > 0, 'the word itself is found');
  assert.notEqual(draws[0].slug, 'deploy/node');
  assert.ok(
    draws.every((result) => result.slug !== 'deploy/node' || !result.snippet.includes('AWS')),
    'no result is there for AWS',
  );
  // What keeps a question about logs out of the answer about cost is a word too.
  assert.notEqual(search(indexes.en, 'cost of logs')[0]?.id, 'what-does-it-cost');
  assert.equal(
    search(indexes.en, 'catalog cost')[0]?.id,
    'what-does-it-cost',
    '"catalog" is not a question about logs',
  );
});
