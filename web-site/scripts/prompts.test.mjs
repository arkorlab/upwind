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

for (const relative of ['get-started/quick-start.md', 'ja/get-started/quick-start.md']) {
  test(`${relative}: verify the new app in development and then test its Workers build locally`, async () => {
    const { found } = await prompts(relative);
    const [{ prompt }] = found;
    // Port 3000 can be serving a different app, even another Upwind project.
    assert.doesNotMatch(prompt, /:3000\b|upwind(?:@latest)? deploy\b/u);
    inOrder(
      prompt,
      '`dev`',
      '`/__upwind/health`',
      '`projectDir`',
      '`build`',
      '`.arkor/bundle.json`',
      '`upwind preview --check`',
    );
  });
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
      .find((section) => section.includes('existing-app#try-it-on-a-copy-first'));
    assert.ok(trial);
    assert.doesNotMatch(trial, /upwind(?:@latest)? deploy\b/u);
    // The trial's own check exits. A separate server must be running to inspect the response body.
    inOrder(
      trial,
      'npx --yes upwind@latest migrate /path/to/app --dry-run --json',
      // The diagnosis runs none of the project's code. All that follows does.
      locale === 'ja' ? '許可された場合だけ' : 'Only with approval',
      'npx --yes upwind@latest try /path/to/app --path /products/1 --keep --json',
      '`--env-file`',
      // The preview runs in another directory, where a relative path is another file.
      locale === 'ja' ? '絶対パス' : 'absolute path',
      // For a project that asks for a tag of Next.js, which need not be latest, and has no lockfile.
      locale === 'ja' ? 'そのタグが指すバージョン' : 'the version behind that tag',
      'npm view next@latest version',
      '`verdict`',
      '`copy`',
      // For a name in deploy.secrets, the shell's value wins over the file's.
      locale === 'ja' ? '本番環境の値がないシェル' : 'from a shell without production values',
      'npx upwind preview --port 0',
      // The copy keeps no --env-file: without it here, a page that needs a value answers 500.
      '`--env-file`',
      'Ctrl+C',
      locale === 'ja' ? '未検証' : 'untested',
      'existing-app#remove-upwind',
      'npx next build',
      // A build reads its environment, and takes no --env-file.
      locale === 'ja' ? 'テスト用の値を設定' : 'the test values set as environment variables',
    );
  });

  test(`${relative}: the linked trial leaves the project alone and says how to go on without a lockfile`, async () => {
    const { found, locale } = await prompts(relative.replace('client-projects', 'existing-app'));
    const [{ prompt }] = found;
    assert.match(prompt, /Do not change the project|プロジェクトの変更、/u);
    assert.doesNotMatch(prompt, /upwind(?:@latest)? (?:deploy|migrate)\b/u);
    // With next: latest and no lockfile, a trial stops before it installs anything. The version it
    // needs is looked up outside the project: npm run in it, or in a clone, sends the registry that
    // its .npmrc names whatever token the file takes from the shell.
    inOrder(
      prompt,
      '`postinstall`',
      'npx --yes upwind@latest try',
      '`verdict`',
      '`needsDecision`',
      '`next-unknown`',
      // An app can ask for canary, and another release says nothing about the one it gets.
      ...(locale === 'ja'
        ? ['空のディレクトリーで', 'そのタグが指すバージョン']
        : ['the version behind that tag', 'from that empty directory']),
      'npm view next@latest version',
      'clone',
      '`package.json`',
      '`--env-file',
      '`--keep`',
      '`copy`',
      // A config that names the adapter whatever VERCEL says, as the guide writes it, keeps it in.
      'VERCEL=1 ./node_modules/.bin/next build',
      // The copy keeps no --env-file: without its values, a build that needs one fails either way.
      '`--env-file`',
      locale === 'ja' ? 'ビルドでは環境変数そのものを設定' : 'that build the variables themselves',
      '`adapterPath`',
      // A page that redirects or asks for a sign-in stays unverified, however often it is asked.
      ...(locale === 'ja'
        ? ['まだリクエストしていない', '`notVerified`']
        : ['`notVerified`', 'was not asked']),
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
  const end = skill.indexOf('## 2. Try it on a copy');
  assert.ok(start !== -1 && end > start);
  const diagnose = skill.slice(start, end);
  for (const line of diagnose.split('\n')) {
    // Every line of the check that speaks of trying several apps says it is a trial's.
    if (/try each/u.test(line)) {
      assert.match(line, /In a trial/u, line);
    }
  }
  assert.match(diagnose, /report the list and stop/u);
  assert.match(diagnose, /report the version as unknown/u);
  assert.match(diagnose, /A check ends here\./u);
  // With next: latest and no lockfile, a trial stops before it installs anything: the version it
  // needs is looked up outside the project, whose .npmrc npm would obey, and written into a clone.
  const trial = skill.slice(end, skill.indexOf('## 4. Report'));
  inOrder(
    trial,
    '`postinstall`',
    'npx --yes upwind@latest try "$app" --json',
    '`verdict`',
    // The verdict is `works` with a named page that redirected: nobody has seen what is behind it.
    '`notVerified`',
    'a page that answered with a redirect or asked for a sign-in',
    '`next-unknown`',
    'the version behind that tag',
    'from outside the project',
    'npm view next@latest version',
    'clone the project to a temporary directory',
    'commit it in the clone',
    '`--keep`',
    // A config that names the adapter whatever VERCEL says, as the guide writes it, keeps it in.
    'VERCEL=1 ./node_modules/.bin/next build',
    '`adapterPath`',
  );
  // A script of the project can write to the project itself while the copy is installed.
  assert.match(
    skill.slice(skill.indexOf('## 4. Report')),
    /Where it is `false`, say what changed/u,
  );
  // The copy the site serves is the source, word for word.
  assert.equal(await readFile(path.join(SITE, 'public/SKILL.md'), 'utf8'), skill);
});
