/**
 * What the site's analytics really send, from a real browser running the real SDK: starts the site
 * under `upwind dev` with a PostHog of its own on this machine, does what a visitor does — with a
 * marked word in every place a visitor's text can be — and reads every byte that arrived.
 *
 *     node scripts/check-analytics.mjs
 *
 * Fails when the marked word is in any request, when a request was made that this site does not make
 * (a recording, a flags request, one to a host it does not name in `ELSEWHERE`), or when an event the site relies on did not arrive: a check that
 * nothing leaks passes trivially where nothing is sent.
 *
 * What the site hands a coding agent is checked on the way (`handOff`): the prompt, the repository in
 * it and the links are a visitor's words too, and the page must say what became of a copy.
 *
 * The browser is the machine's own Chrome, or the one `CHROME_PATH` names.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

import { chromium } from 'playwright-core';

const SITE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SDK = path.join(SITE, 'node_modules/posthog-js/dist');
const SECRET = 'zqsecret';
const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const START_MS = 60_000;
const ARRIVAL_MS = 15_000;

/** @type {{ url: string, body: string }[]} */
const requests = [];
/** The hosts the browser asks besides the site: a picture on the landing page, and links followed. */
const ELSEWHERE = new Set([
  'https://api.producthunt.com',
  'https://claude.ai',
  'https://cursor.com',
]);
/** Every address the browser asked, whoever answers there. */
const addresses = [];

/** A body as the text it is: the SDK compresses a request, and encodes a beacon. */
function decoded(raw, url) {
  if (raw[0] === 0x1f && raw[1] === 0x8b) {
    return gunzipSync(raw).toString('utf8');
  }
  const text = raw.toString('utf8');
  return url.includes('compression=base64') ? Buffer.from(text, 'base64').toString('utf8') : text;
}

/** PostHog, as far as the SDK asks: its scripts, a project with every feature on, and the events. */
const posthog = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }
  const url = request.url ?? '/';
  requests.push({ url, body: decoded(Buffer.concat(chunks), url) });
  const { pathname } = new URL(url, 'http://localhost');
  if (pathname.startsWith('/static/')) {
    try {
      const script = await readFile(path.join(SDK, path.basename(pathname)));
      response.setHeader('content-type', 'text/javascript');
      response.end(script);
    } catch {
      response.writeHead(404).end();
    }
    return;
  }
  response.setHeader('content-type', 'application/json');
  response.end(
    JSON.stringify(
      pathname.endsWith('/config')
        ? {
            autocapture_opt_out: false,
            captureDeadClicks: true,
            hasFeatureFlags: true,
            heatmaps: true,
            sessionRecording: { endpoint: '/s/' },
            supportedCompression: ['gzip'],
          }
        : { featureFlags: {}, status: 1 },
    ),
  );
});

function events() {
  // A body that is not JSON fails here: one this cannot read is one it cannot vouch for.
  return requests
    .filter(({ body }) => body !== '')
    .flatMap(({ body }) => {
      const parsed = JSON.parse(body);
      return Array.isArray(parsed) ? parsed : (parsed.batch ?? [parsed]);
    });
}

/** Wait until something holds, rather than for a time that is too long here and too short there. */
async function until(what, holds, limit = ARRIVAL_MS) {
  const deadline = Date.now() + limit;
  while (!(await holds())) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}; arrived: ${names().join(', ')}`);
    }
    await sleep(100);
  }
}

function names() {
  return [...new Set(events().map(({ event }) => event))].toSorted();
}

const arrived = (name) => until(name, () => names().includes(name));

async function freePort() {
  const probe = createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/** The clipboard as a browser that allows it has it, and as one that refuses. */
function clipboard(page, allows) {
  return page.evaluate((allowed) => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text) => {
          if (!allowed) {
            throw new DOMException('refused', 'NotAllowedError');
          }
          globalThis.copiedText = text;
        },
      },
    });
  }, allows);
}

/** The landing page's prompts and a documentation page's, by keyboard, copied, refused and linked. */
async function handOff(page, origin) {
  const repository = `${SECRET}/app`;
  await page.goto(origin);
  const section = page.locator('#content section[data-track-section="agent"]');
  const prompt = section.getByRole('region', { name: 'The prompt' });
  const field = section.getByRole('textbox');
  const first = await prompt.textContent();
  assert.match(first, /migrate --dry-run --json/u);

  // Typed a letter at a time; the page must be interactive before the first of them.
  const asked = [];
  page.on('request', (request) => asked.push(request.url()));
  await until('the page to be interactive', async () => {
    await field.fill('');
    await field.fill(`https://user:${SECRET}@github.com/${repository}?token=${SECRET}`);
    return (await prompt.textContent()).includes(`GitHub repository ${repository}.`);
  });
  assert.ok(!(await prompt.textContent()).includes('token='), 'only the owner and name are kept');
  assert.ok(!asked.some((url) => url.includes(SECRET)), 'nothing is fetched for a repository');
  assert.ok(!page.url().includes(SECRET), "the page's own address does not take the repository");

  // What is linked, what is copied and what is shown are one text.
  const shown = await prompt.textContent();
  const link = (name) => section.getByRole('link', { name });
  const target = async (name) => new URL(await link(name).getAttribute('href')).searchParams;
  assert.equal((await target('Claude Code')).get('q'), shown);
  assert.equal((await target('Claude Code')).get('repo'), repository);
  assert.equal((await target('Codex')).get('prompt'), shown);
  assert.equal((await target('Cursor')).get('text'), shown);
  await clipboard(page, true);
  await section.getByRole('button', { name: 'Copy prompt' }).click();
  await section.getByRole('button', { name: 'Copied', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => globalThis.copiedText), shown);
  // Said of the text that was copied, and not of the next one.
  await field.fill(`${repository}2`);
  assert.equal(await section.getByRole('button', { name: 'Copied', exact: true }).count(), 0);
  await arrived('landing:agent_prompt_copy');

  // By keyboard: the next goal, and a field that says what is wrong once it is left.
  await section.getByRole('radio').first().focus();
  await page.keyboard.press('ArrowDown');
  assert.match(await prompt.textContent(), /deploy\/vercel\.md/u);
  await arrived('landing:agent_goal_click');
  await field.fill('arkorlab/upwind');
  await field.press('Tab');
  await section.getByText('That is Upwind’s own repository').waitFor();
  assert.ok(!(await prompt.textContent()).includes('GitHub repository arkorlab/upwind'));
  await field.fill(repository);

  // Refused: it never says "Copied", and the whole prompt is selected for the reader to copy.
  await clipboard(page, false);
  await section.getByRole('button', { name: 'Copy prompt' }).click();
  await section.getByRole('button', { name: /^Not copied/u }).waitFor();
  const selected = await page.evaluate(() => getSelection()?.toString());
  assert.equal(selected, await prompt.textContent());
  // Refused only once the goal has changed: the next goal's prompt is not selected in its place.
  await page.evaluate(() => {
    getSelection()?.removeAllRanges();
    navigator.clipboard.writeText = () =>
      new Promise((_, reject) => {
        globalThis.refuse = () => reject(new Error('refused'));
      });
  });
  await section.getByRole('button', { name: /^(?:Copy prompt|Not copied)/u }).click();
  await section.getByRole('radio').last().check();
  await page.evaluate(() => globalThis.refuse());
  // Captured after the prompt would have been selected; the refusal before it was of the same goal.
  await until(
    'the late refusal',
    () =>
      events().filter(
        ({ event, properties }) =>
          event === 'landing:agent_prompt_copy' && properties.goal_name === 'keep_vercel',
      ).length === 2,
  );
  assert.equal(await page.evaluate(() => getSelection()?.toString()), '');
  assert.ok(
    await section
      .getByRole('radio')
      .last()
      .evaluate((radio) => radio === document.activeElement),
  );

  await section.getByRole('radio').nth(1).check();
  await clipboard(page, false);
  await section.getByRole('button', { name: 'Copy command' }).click();
  await arrived('landing:agent_command_copy');

  await link('Claude Code').click();
  await link('Cursor').click();
  await until('two links to agents', () => agentLinks().length === 2);

  // The Agent Skill the prompts name, and only where the prompt names it: a repository's name is not that.
  await section.getByRole('radio', { name: 'Look into an error' }).check();
  await field.fill(`${SECRET}/SKILL.md`);
  assert.ok((await prompt.textContent()).includes(`${SECRET}/SKILL.md`));
  assert.equal(await section.locator('a[href="/SKILL.md"]').count(), 0);
  await section.getByRole('radio').first().check();
  assert.match(await prompt.textContent(), /https:\/\/www\.stayingupwind\.com\/SKILL\.md/u);
  await section.locator('a[href="/SKILL.md"]').click();
  await page.waitForURL('**/SKILL.md');
  await until('the link to the Skill', () =>
    events().some(
      ({ event, properties }) =>
        event === 'site:internal_link_click' && properties.destination_path === '/SKILL.md',
    ),
  );

  // A documentation page's own prompt, refused too: its folded text opens.
  await page.goto(`${origin}/docs/deploy/vercel`);
  const card = page.locator('[data-prompt]').first();
  await clipboard(page, false);
  await until('the refused prompt to open', async () => {
    await card.getByRole('button').first().click();
    return card.locator('details[open] pre').isVisible();
  });
  // Last: the browser asks whether to open the app, and takes no other click until it is answered.
  await card.getByRole('link', { name: 'Codex' }).click();
  await until('a third link to an agent', () => agentLinks().length === 3);
}

/** Without JavaScript: the first goal's prompt and its links, and no way to pick a goal they are not for. */
async function withoutScript(browser, origin) {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.goto(origin);
  const section = page.locator('#content section[data-track-section="agent"]');
  const shown = await section.getByRole('region', { name: 'The prompt' }).textContent();
  const link = await section.getByRole('link', { name: 'Claude Code' }).getAttribute('href');
  assert.equal(new URL(link).searchParams.get('q'), shown);
  assert.ok(await section.getByRole('radio').first().isChecked());
  for (const control of await section.locator('input').all()) {
    assert.ok(await control.isDisabled(), 'a control that does nothing is disabled');
  }
  await page.close();
}

const agentLinks = () => events().filter(({ event }) => event === 'site:agent_link_click');

/** What a visitor does, with `SECRET` in all of it. */
async function visit(origin) {
  const executablePath = process.env['CHROME_PATH'];
  const browser = await chromium.launch({
    ...(executablePath === undefined ? { channel: 'chrome' } : { executablePath }),
    // The SDK sends nothing for a browser that says it is automated. Said of the whole browser and
    // not of a page: a page's own override is gone by the time it unloads, and its last events with it.
    args: [
      '--disable-blink-features=AutomationControlled',
      `--user-agent=${USER_AGENT}`,
      // Nothing leaves this machine, whatever a page asks for.
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  try {
    const context = await browser.newContext({ timezoneId: 'Asia/Tokyo' });
    context.on('request', (request) => addresses.push(request.url()));
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgentData', { get: () => undefined });
    });
    // The agents' own sites are not part of this: a link to one is followed, and answered here.
    await context.route(/^https:\/\/(?:claude\.ai|cursor\.com)\//u, (route) =>
      route.fulfill({ contentType: 'text/html', body: '' }),
    );
    const page = await context.newPage();
    const query = `?repo=${SECRET}/app&token=${SECRET}&utm_source=newsletter&utm_campaign=https://${SECRET}.example&utm_content=${SECRET}&utm_term=${SECRET}`;
    await page.goto(`${origin}/docs/get-started/existing-app${query}#${SECRET}`, {
      referer: `https://github.com/${SECRET}/app?q=${SECRET}`,
    });
    await arrived('$pageview');
    // The first event can come before React has hydrated the article. A node added until then is a
    // mismatch: React renders the page again without it, and the click below waits for a link that is gone.
    await page.waitForFunction(() =>
      Object.keys(document.querySelector('main') ?? {}).some((key) => key.startsWith('__react')),
    );

    // A link that hands an assistant a prompt, with something of the visitor's in it.
    await page.evaluate((secret) => {
      const link = document.createElement('a');
      link.id = 'assistant';
      link.target = '_blank';
      link.href = `https://claude.ai/new?q=${secret}`;
      link.title = secret;
      link.textContent = secret;
      link.addEventListener('click', (event) => event.preventDefault());
      const field = document.createElement('input');
      field.id = 'field';
      field.name = 'repository';
      document.querySelector('main')?.prepend(link, field);
    }, SECRET);
    await page.click('#assistant');
    await page.fill('#field', SECRET);
    await page.press('#field', 'Tab');
    await arrived('site:outbound_link_click');
    await arrived('$autocapture');

    // Copied by hand, and typed into the search.
    await page.evaluate(() => {
      const link = document.querySelector('#assistant');
      if (link !== null) {
        getSelection()?.selectAllChildren(link);
      }
    });
    await page.keyboard.press('Control+C');
    await page.evaluate(() => getSelection()?.removeAllRanges());
    await page.keyboard.press('Control+KeyK');
    await arrived('docs:search_dialog_view');
    await page.keyboard.type(SECRET);
    await arrived('docs:search_results_view');
    await page.keyboard.press('Escape');
    await arrived('docs:search_dialog_cancel');

    // An error that names something of the visitor's, and one that is no error at all.
    await page.evaluate((secret) => {
      setTimeout(() => {
        throw new TypeError(`no such repository: ${secret}`);
      }, 0);
      Promise.reject(secret);
    }, SECRET);
    await arrived('$exception');

    // A click on nothing, which is a dead click and a point of the heatmap.
    await page.evaluate(() => {
      const nothing = document.createElement('p');
      nothing.id = 'nothing';
      nothing.textContent = 'nothing';
      document.querySelector('main')?.prepend(nothing);
    });
    await page.click('#nothing');
    await arrived('$dead_click');
    await arrived('$$heatmap');
    await arrived('$web_vitals');

    await withoutScript(browser, origin);
    await handOff(page, origin);
    await page.goto(`${origin}/docs/${SECRET}?x=${SECRET}`);
    await arrived('site:not_found_view');
    // The last page's own, by its address: every page before it has sent one already, or will.
    const lastLeave = () =>
      events().filter(
        ({ event, properties }) =>
          event === '$pageleave' && properties.$current_url === `${origin}/docs/(unknown)`,
      ).length;
    assert.equal(lastLeave(), 0);
    await page.goto('about:blank');
    await until('the last $pageleave', () => lastLeave() > 0);
  } finally {
    await browser.close();
  }
}

await new Promise((resolve) => posthog.listen(0, '127.0.0.1', resolve));
const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const server = spawn(
  process.execPath,
  [path.join(SITE, 'node_modules/upwind/dist/cli.js'), 'dev', '--port', String(port)],
  {
    cwd: SITE,
    env: {
      ...process.env,
      NEXT_PUBLIC_POSTHOG_HOST: `http://127.0.0.1:${posthog.address().port}`,
      NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'phc_check',
      NEXT_TELEMETRY_DISABLED: '1',
      UPWIND_TELEMETRY_DISABLED: '1',
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  },
);
const stopped = new Promise((resolve) => server.once('exit', resolve));
try {
  await until(
    'the dev server',
    async () => {
      assert.equal(server.exitCode, null, 'the dev server stopped');
      try {
        return (await fetch(`${origin}/__upwind/health`)).ok;
      } catch {
        return false;
      }
    },
    START_MS,
  );
  await visit(origin);
} finally {
  server.kill('SIGTERM');
  await stopped;
  posthog.closeAllConnections();
  posthog.close();
}

for (const { url, body } of requests) {
  const at = body.indexOf(SECRET);
  assert.ok(!url.includes(SECRET), `a visitor's text is in a request's address: ${url}`);
  assert.equal(at, -1, `a visitor's text was sent to ${url}: …${body.slice(at - 200, at + 40)}…`);
  assert.ok(!body.includes('claude.ai/'), `a link to an assistant was sent whole to ${url}`);
  assert.ok(!body.includes('migrate --dry-run'), `a prompt was sent to ${url}`);
}
assert.deepEqual(
  addresses.filter((address) => {
    const url = new URL(address);
    // An app's own scheme, `codex:`, is no request: the browser hands it to the app.
    return url.protocol.startsWith('http') && url.origin !== origin && !ELSEWHERE.has(url.origin);
  }),
  [],
  'the site, which relays the analytics, is the only other host the browser asks',
);
const paths = [...new Set(requests.map(({ url }) => url.split('?')[0]))];
assert.deepEqual(
  paths.filter((item) => !/^\/(?:e|i\/v0\/e)\/$|^\/static\//u.test(item)),
  [],
  'only events are sent, and only scripts are fetched',
);
assert.ok(!paths.some((item) => item.includes('recorder')), 'the session recorder was fetched');

const all = events();
const landed = all.find(({ event }) => event === '$pageview');
assert.equal(landed.properties.$current_url, `${origin}/docs/get-started/existing-app`);
assert.equal(landed.properties.$referrer, 'https://github.com/');
assert.equal(landed.properties.utm_source, 'newsletter');
assert.equal(landed.properties.utm_campaign, undefined);
assert.equal(landed.properties.docs_slug, 'get-started/existing-app');
const missing = all.find(({ event }) => event === 'site:not_found_view');
assert.equal(missing.properties.$pathname, '/docs/(unknown)');
const [claude, cursor, docs] = agentLinks().map(({ properties }) => properties);
assert.equal(claude.agent_name, 'claude_code');
assert.equal(claude.goal_name, 'keep_vercel');
assert.equal(claude.link_placement, 'agent');
assert.equal(cursor.agent_name, 'cursor');
assert.equal(docs.agent_name, 'codex');
assert.equal(docs.prompt_title, 'Make this Upwind project deploy on Vercel');
const copies = all.filter(({ event }) => event === 'landing:agent_prompt_copy');
assert.deepEqual(
  copies.map(({ properties }) => properties.is_success),
  [true, false, false],
);
assert.ok(
  all.some(({ event, $set }) => event === '$set' && $set?.$internal_or_test_user === true) ||
    all.some(({ properties }) => properties.$set?.$internal_or_test_user === true),
  'a visitor on this machine is marked as internal',
);
console.log(
  `analytics: ${all.length} events of ${names().length} kinds, none with a visitor's text`,
);
