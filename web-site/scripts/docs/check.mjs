/**
 * `node scripts/docs/check.mjs` — the documentation's own test, run before a change to it lands.
 *
 * It compiles every page the way the build does (so a broken directive fails here, with the line),
 * and then holds the pages to one another:
 *
 * - every file under `src/content/docs/` is in `src/lib/docs/registry.ts` and `nav.ts`, and every
 *   slug those name has a file;
 * - every link to `/docs/…` names a page that exists, and every `#fragment` a heading on it;
 * - every `::diagram` names a diagram `components/docs/diagram.tsx` draws.
 *
 * It prints every problem it finds rather than the first, and exits non-zero if there was one.
 */

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { compileDocsPage, docsFile } from './compile.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CONTENT = path.join(ROOT, 'src/content/docs');
const SITE_URL = 'https://www.stayingupwind.com';

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      const full = path.join(directory, entry.name);
      return entry.isDirectory() ? walk(full) : entry.name.endsWith('.md') ? [full] : [];
    }),
  );
  return files.flat();
}

function quoted(source) {
  return [...source.matchAll(/^\s+'([a-z0-9/-]*)'(?::|,)/gmu)].map((match) => match[1]);
}

const problems = [];
const problem = (message) => problems.push(message);

const files = await walk(CONTENT);
const registry = new Set(
  quoted(await readFile(path.join(ROOT, 'src/lib/docs/registry.ts'), 'utf8')),
);
const nav = quoted(await readFile(path.join(ROOT, 'src/lib/docs/nav.ts'), 'utf8'));
const diagrams = new Set(
  [
    ...(await readFile(path.join(ROOT, 'src/components/docs/diagram.tsx'), 'utf8')).matchAll(
      /^\s+([a-z-]+): [A-Z]\w+,$/gmu,
    ),
  ].map((match) => match[1]),
);

const pages = { en: new Map(), ja: new Map() };
for (const file of files) {
  const relative = path.relative(CONTENT, file).split(path.sep).join('/');
  const { slug, locale, pageUrl, markdownUrl, original } = docsFile(relative, SITE_URL);
  const source = await readFile(file, 'utf8');
  try {
    const page = await compileDocsPage(source, {
      file: path.relative(ROOT, file),
      siteUrl: SITE_URL,
      pageUrl,
      markdownUrl,
      locale,
      englishSource:
        locale === 'ja' ? await readFile(path.join(CONTENT, original), 'utf8') : undefined,
    });
    if (locale === 'ja' && page.markdown.includes('](#')) {
      problem(`${relative}: Japanese Markdown section links need the page URL`);
    }
    const ids = new Set();
    const collect = (node) => {
      if (typeof node.properties?.id === 'string') {
        ids.add(node.properties.id);
      }
      for (const child of node.children ?? []) {
        collect(child);
      }
    };
    collect(page.tree);
    pages[locale].set(slug, { file, source, page, ids });
  } catch (error) {
    problem(error instanceof Error ? error.message : String(error));
  }
  if (!registry.has(slug)) {
    problem(`${path.relative(ROOT, file)}: not in src/lib/docs/registry.ts`);
  }
  if (!nav.includes(slug)) {
    problem(`${path.relative(ROOT, file)}: not in src/lib/docs/nav.ts`);
  }
}
for (const slug of new Set([...registry, ...nav])) {
  const { en, ja } = pages;
  if (!en.has(slug) || !ja.has(slug)) {
    problem(`"${slug}" needs both an English page and its Japanese translation`);
  } else if (en.get(slug).page.frontmatter.status !== ja.get(slug).page.frontmatter.status) {
    problem(`"${slug}" has different release status across translations`);
  }
}

function checkLinks(entries) {
  for (const [slug, { file, source, ids }] of entries) {
    const relative = path.relative(ROOT, file);
    const lines = source.split('\n');
    lines.forEach((line, index) => {
      for (const match of line.matchAll(/(?:\]\(|href=")(\/docs[^)"\s]*|#[^)"\s]+)/gu)) {
        const target = match[1];
        if (target.startsWith('#')) {
          if (!ids.has(decodeURIComponent(target.slice(1)))) {
            problem(`${relative}:${index + 1}: no heading "${target}" on this page`);
          }
          continue;
        }
        if (/\.md(?:#|$)/u.test(target)) {
          continue;
        }
        const [pathname, fragment] = target.split('#');
        const linked = pathname.replace(/^\/docs\/?/u, '').replace(/\/$/u, '');
        const entry = entries.get(linked);
        if (entry === undefined) {
          problem(`${relative}:${index + 1}: no page at ${pathname}`);
        } else if (
          fragment !== undefined &&
          fragment !== '' &&
          !entry.ids.has(decodeURIComponent(fragment))
        ) {
          problem(`${relative}:${index + 1}: ${pathname} has no heading "#${fragment}"`);
        }
      }
      for (const match of line.matchAll(/::diagram\{[^}]*name="([^"]*)"/gu)) {
        if (!diagrams.has(match[1])) {
          problem(
            `${relative}:${index + 1}: no diagram named "${match[1]}" (there are: ${[...diagrams].join(', ')})`,
          );
        }
      }
    });
    if (slug !== '' && !source.includes('\n## ')) {
      problem(`${relative}: has no ## heading`);
    }
  }
}

checkLinks(pages.en);
checkLinks(pages.ja);

if (problems.length > 0) {
  console.error(problems.map((message) => `✗ ${message}`).join('\n'));
  console.error(`\n${problems.length} problem(s) in ${files.length} page(s).`);
  process.exitCode = 1;
} else {
  console.log(`✓ ${files.length} pages compile, and every link between them resolves.`);
}
