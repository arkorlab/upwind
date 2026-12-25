import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { agentLink, AGENTS, LINK_LIMIT } from '../src/lib/agent-links.ts';
import { docsChrome } from '../src/lib/docs/chrome.ts';
import { compileDocsPage, docsFile } from './docs/compile.mjs';

/*
 * What an agent is told, where two sentences of it once disagreed: a prompt or the Agent Skill that
 * says "change nothing" in one place and asks for an install, or for a page from the network, in
 * another leaves the choice to whichever sentence the agent weighs more.
 */

const SITE = path.join(import.meta.dirname, '..');
const SITE_URL = 'https://upwind.surf';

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
      found.push(node.properties);
    }
    for (const child of node?.children ?? []) {
      walk(child);
    }
  })(page.tree);
  // Long links refer to a prompt in the Markdown by title. The prompt extracted from there
  // must make sense by itself, including where the guide it refers to can be read.
  const exported = [...page.markdown.matchAll(/^`{4}text\n([\s\S]*?)\n`{4}$/gmu)];
  assert.deepEqual(
    exported.map((match) => match[1]),
    found.map(({ prompt }) => prompt),
  );
  return { found, markdownUrl, markdown: page.markdown, locale };
}

function inOrder(text, ...steps) {
  let offset = 0;
  for (const step of steps) {
    const at = text.indexOf(step, offset);
    assert.ok(at >= 0, `missing or out of order: ${step}`);
    offset = at + step.length;
  }
}

for (const relative of ['get-started/client-projects.md', 'ja/get-started/client-projects.md']) {
  test(`${relative}: the read-only prompt names its one page once, as the exception it is`, async () => {
    const { found, markdownUrl, markdown, locale } = await prompts(relative);
    assert.equal(found.length, 1);
    const [{ prompt, title }] = found;
    // The guide was once missing from the Markdown and named twice on the copy button.
    assert.equal(prompt.split(markdownUrl).length - 1, 1, 'the guide is named once');
    const guide = await readFile(
      path.join(SITE, 'src/content/docs', relative.replace('client-projects', 'agents')),
      'utf8',
    );
    const footer = prompt.split('\n').at(-1);
    assert.ok(footer.includes(markdownUrl));
    assert.ok(guide.includes(footer.replace('get-started/client-projects', '<slug>')));
    // It forbids the network, so the one fetch it asks for has to be said to be allowed.
    assert.match(prompt, /one exception|例外は/u);
    assert.equal((prompt.match(/https:\/\/upwind\.surf/gu) ?? []).length, 1);

    const reference = docsChrome(locale).promptByReference(markdownUrl, title);
    assert.ok(markdown.includes(` — ${title}**`));
    assert.ok(reference.includes(title));
    assert.equal(reference.split(markdownUrl).length - 1, 1);
    for (const agent of AGENTS) {
      assert.ok(agentLink(agent, reference).length <= LINK_LIMIT);
    }
  });

  test(`${relative}: keep the copy until the preview and the build without Upwind are done`, async () => {
    const { markdown, locale } = await prompts(relative);
    const trial = markdown
      .split('\n## ')
      .find((section) => section.includes('#prepare-a-copy-for-a-trial'));
    assert.ok(trial);
    assert.doesNotMatch(trial, /upwind(?:@latest)? (?:try|deploy)\b/u);
    // --check exits. A separate server must be running to inspect the response body.
    inOrder(
      trial,
      'npx --yes upwind@latest migrate /path/to/app --dry-run --json',
      'existing-app#prepare-a-copy-for-a-trial',
      '`supported`',
      'npx --yes upwind@latest migrate --apply --json',
      '`manual`',
      '`next`',
      '`.arkor/bundle.json`',
      'npx upwind preview --check',
      'npx upwind preview --port 0',
      'Ctrl+C',
      locale === 'ja' ? '未検証' : 'untested',
      'existing-app#remove-upwind',
      'npx next build',
    );
  });

  test(`${relative}: the linked copy instructions resolve unknown versions before applying`, async () => {
    const { markdown, found } = await prompts(relative.replace('client-projects', 'existing-app'));
    const preparation = markdown.slice(0, markdown.indexOf('````text'));
    inOrder(
      preparation,
      '`origin`',
      '`postinstall`',
      'migrate --dry-run --json',
      '`unknown`',
      '`supported`',
    );
    inOrder(
      found[0].prompt,
      '`origin`',
      '`project.next.support`',
      '`unknown`',
      '`supported`',
      'npx --yes upwind@latest migrate --apply --json',
      '`manual`',
      'upwind preview --check',
      'upwind preview --port 0',
    );
  });
}

for (const relative of ['deploy/hosting-providers.md', 'ja/deploy/hosting-providers.md']) {
  test(`${relative}: the review reads two public pages and starts no migration`, async () => {
    const { found, markdownUrl, locale } = await prompts(relative);
    assert.equal(found.length, 1);
    const [{ prompt }] = found;
    const contract = markdownUrl.replace('hosting-providers', 'other-hosts');
    // Every page it may fetch is named once, and it says that fetching them is the exception.
    assert.deepEqual(
      (prompt.match(/https:\/\/upwind\.surf[\w./-]+/gu) ?? []).toSorted(),
      [markdownUrl, contract].toSorted(),
    );
    assert.match(prompt, locale === 'ja' ? /例外は/u : /one exception/u);
    // It is for the platform's own code: the check of an app is another prompt.
    assert.doesNotMatch(prompt, /migrate|npx/u);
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
  // With next: latest and no lockfile, --apply exits 1 and supplies no install command.
  // Check the copy first, resolve the original dependencies if needed, then diagnose again.
  const trial = skill.slice(skill.indexOf('## 3. Build'), skill.indexOf('## 4. Report'));
  inOrder(
    trial,
    '`postinstall`',
    'npx --yes upwind@latest migrate --dry-run --json',
    '`unknown`',
    'no other blocker',
    'install the original dependencies',
    'npx --yes upwind@latest migrate --dry-run --json',
    'exits 0',
    '`supported`',
    'npx --yes upwind@latest migrate --apply --json',
    'exits 0',
    '`manual`',
    'install the migrated dependencies',
  );
  // The copy the site serves is the source, word for word.
  assert.equal(await readFile(path.join(SITE, 'public/SKILL.md'), 'utf8'), skill);
});
