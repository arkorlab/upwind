import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { compileDocsPage, docsFile } from './docs/compile.mjs';

/*
 * What an agent is told, where two sentences of it once disagreed: a prompt or the Agent Skill that
 * says "change nothing" in one place and asks for an install, or for a page from the network, in
 * another leaves the choice to whichever sentence the agent weighs more.
 */

const SITE = path.join(import.meta.dirname, '..');
const SITE_URL = 'https://www.stayingupwind.com';

/** The text of every `:::prompt` of a page, as it is copied. */
async function prompts(relative) {
  const content = path.join(SITE, 'src/content/docs');
  const { pageUrl, markdownUrl, locale, original } = docsFile(relative, SITE_URL);
  const page = await compileDocsPage(await readFile(path.join(content, relative), 'utf8'), {
    file: relative,
    siteUrl: SITE_URL,
    pageUrl,
    markdownUrl,
    locale,
    englishSource:
      locale === 'ja' ? await readFile(path.join(content, original), 'utf8') : undefined,
  });
  const found = [];
  (function walk(node) {
    if (node?.tagName === 'docs-prompt') {
      found.push(String(node.properties.prompt));
    }
    for (const child of node?.children ?? []) {
      walk(child);
    }
  })(page.tree);
  return { found, markdownUrl };
}

for (const relative of ['get-started/client-projects.md', 'ja/get-started/client-projects.md']) {
  test(`${relative}: the read-only prompt names its one page once, as the exception it is`, async () => {
    const { found, markdownUrl } = await prompts(relative);
    assert.equal(found.length, 1);
    const [prompt] = found;
    // Once: the compiler ends every prompt with the page's address, and the body once asked again.
    assert.equal(prompt.split(markdownUrl).length - 1, 1, 'the guide is named once');
    assert.ok(
      prompt
        .trimEnd()
        .endsWith(relative.startsWith('ja/') ? '読んでください。' : 'before you start.'),
    );
    // It forbids the network, so the one fetch it asks for has to be said to be allowed.
    assert.match(prompt, /one exception|例外は/u);
    assert.equal((prompt.match(/https:\/\/www\.stayingupwind\.com/gu) ?? []).length, 1);
  });
}

test('the Agent Skill keeps a check apart from a trial', async () => {
  const skill = await readFile(path.join(SITE, '../skills/upwind/SKILL.md'), 'utf8');
  const start = skill.indexOf('## 1. Diagnose, read-only');
  const end = skill.indexOf('## 2. Make a disposable copy');
  assert.ok(start !== -1 && end > start);
  const diagnose = skill.slice(start, end);
  // The install is step 3's, in the copy: step 1 once sent a reader to "the install in step 2".
  assert.doesNotMatch(diagnose, /install in step 2/u);
  for (const line of diagnose.split('\n')) {
    // Every line of the check that speaks of installing or trying says it is a trial's.
    if (/after the install|try each/u.test(line)) {
      assert.match(line, /In a trial/u, line);
    }
  }
  assert.match(diagnose, /report the list and stop/u);
  assert.match(diagnose, /report the version as unknown/u);
  // The copy the site serves is the source, word for word.
  assert.equal(await readFile(path.join(SITE, 'public/SKILL.md'), 'utf8'), skill);
});
