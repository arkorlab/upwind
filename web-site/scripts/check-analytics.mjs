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
 * What the site hands a coding agent is checked on the way (`handOff`): the prompt that is copied is
 * the one that is linked and shown, and the page must say what became of a copy.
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

import { CHECK_COPY } from '../src/content/check.ts';
import { REPORT_COPY } from '../src/content/report.ts';

const SITE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SDK = path.join(SITE, 'node_modules/posthog-js/dist');
const SECRET = 'zqsecret';
const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const START_MS = 60_000;
const ARRIVAL_MS = 15_000;
/** For one click to be found dead and its event sent: PostHog waits 2.75 seconds, then batches for 3. */
const DEAD_CLICK_MS = 8000;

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

/** Where the site is told to send a question about a client's project: what arrives is kept here. */
const questions = [];
const mailbox = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }
  questions.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  response.writeHead(204).end();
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

/** The landing page's prompts and a documentation page's, copied, refused and linked. */
async function handOff(page, origin) {
  await page.goto(origin);
  const copied = () => page.evaluate(() => globalThis.copiedText);

  // The page's one filled button copies the diagnosis's prompt, with nothing chosen or typed first.
  const hero = page.locator('#content section[data-track-section="hero"]');
  await until('the page to be interactive', async () => {
    await clipboard(page, true);
    await hero.locator('#check [data-check-copy]').click();
    await sleep(200);
    return /try Upwind on my existing Next\.js app with `upwind try`/u.test((await copied()) ?? '');
  });
  const first = await copied();
  // What is copied is what the panel shows, to the character.
  assert.equal(await hero.locator('#check [data-check-text]').textContent(), first);
  await hero.getByText(CHECK_COPY.en.copied).waitFor();
  await arrived('landing:agent_prompt_copy');
  await hero.locator('#check [data-check-prompt] summary').click();
  await arrived('landing:prompt_view');

  // The example results: opened, turned to another app, looked into, and the same prompt taken from it.
  await hero.getByRole('button', { name: 'See example results' }).click();
  await arrived('landing:example_report_view');
  const report = page.getByRole('dialog', { name: 'Example results' });
  await report.getByRole('button', { name: 'OpenNext' }).click();
  await arrived('landing:example_report_select');
  const { showUnverified, showChanges, showOutput } = REPORT_COPY.en;
  for (const detail of [showUnverified, showChanges, showOutput]) {
    await report.getByText(detail).filter({ visible: true }).click();
  }
  await until('the details of the example results', () => {
    const seen = events().filter(({ event }) => event === 'landing:example_report_detail_view');
    return (
      seen.map(({ properties }) => properties.detail_name).join() ===
        'unverified,changes,cli_output' &&
      seen.every(({ properties }) => properties.example_name === 'failure')
    );
  });
  await page.evaluate(() => {
    globalThis.copiedText = undefined;
  });
  await report.getByRole('button', { name: /^Copy prompt/u }).click();
  await until('the copy of the results’ prompt', async () => (await copied()) === first);
  await page.keyboard.press('Escape');

  // The panel's switch to the commands and back, and a question opened: each is its own event.
  await hero.getByRole('button', { name: 'Use the CLI' }).click();
  await arrived('site:check_mode_switch');
  await hero.locator('#check [data-check-inspect]').click();
  await until('the choice of the command that only reads', () =>
    events().some(({ properties }) => properties.check_mode === 'inspect'),
  );
  await hero.locator('#check [data-check-switch]').click();
  await page.locator('#faq-compare summary').click();
  await arrived('landing:faq_toggle');

  // The prompts, one job each: the first is the same text, folded away until it is asked for.
  const section = page.locator('#content section[data-track-section="agents"]');
  const prompt = section.locator('pre');
  assert.ok(!(await prompt.isVisible()), 'a prompt is folded away until it is asked for');
  assert.equal(await prompt.textContent(), first);
  await page.evaluate(() => {
    globalThis.copiedText = undefined;
  });
  await section.getByRole('button', { name: 'Copy prompt' }).click();
  await until('the copy of the chosen prompt', async () => (await copied()) === first);

  // Another goal's prompt; refused, it never says "Copied", opens, and is the text selected.
  await section.getByText('Try it and keep Vercel').click();
  await arrived('landing:agent_goal_select');
  await clipboard(page, false);
  await section.getByRole('button', { name: 'Copy prompt' }).click();
  await section.getByText(/^Not copied/u).waitFor();
  await until('the refused prompt to open', () => prompt.isVisible());
  const other = await prompt.textContent();
  assert.match(other, /deploy\/vercel\.md/u);
  await until(
    'the refused prompt to be selected',
    async () => (await page.evaluate(() => getSelection()?.toString())) === other,
  );
  await until('the refusal of the other goal', () =>
    events().some(
      ({ event, properties }) =>
        event === 'landing:agent_prompt_copy' &&
        properties.goal_name === 'keep_vercel' &&
        properties.is_success === false,
    ),
  );
  await hero.locator('#check [data-check-copy]').click();
  await hero.getByText(CHECK_COPY.en.refused).waitFor();

  // The command that does the first goal's work without an agent.
  await page
    .locator('#content section[data-track-section="supported"]')
    .getByRole('button', { name: /upwind@latest migrate/u })
    .click();
  await arrived('landing:agent_command_copy');

  // The Agent Skill the prompt names.
  assert.match(first, /https:\/\/upwind\.surf\/SKILL\.md/u);

  // The guide the chosen prompt is told to read.
  await section.getByRole('link', { name: 'Read the guide' }).click();
  await page.waitForURL('**/docs/deploy/vercel');
  await until('the link to the guide', () =>
    events().some(
      ({ event, properties }) =>
        event === 'site:internal_link_click' &&
        properties.destination_path === '/docs/deploy/vercel',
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
  // A page's prompt can be opened in an agent too; the landing page's is only copied.
  await card.getByRole('link', { name: 'Claude Code' }).click();
  await card.getByRole('link', { name: 'Cursor' }).click();
  await until('two links to agents', () => agentLinks().length === 2);
  // Last: the browser asks whether to open the app, and takes no other click until it is answered.
  await card.getByRole('link', { name: 'Codex' }).click();
  await until('a third link to an agent', () => agentLinks().length === 3);
}

/** Without JavaScript: the first prompt is on the page whole, and no control takes a choice it cannot use. */
async function withoutScript(browser, origin) {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.goto(origin);
  const section = page.locator('#content section[data-track-section="agents"]');
  const shown = await section.locator('pre').textContent();
  assert.match(shown, /try Upwind on my existing Next\.js app/u);
  const controls = await section.locator('input').all();
  assert.equal(controls.length, 7);
  for (const control of controls) {
    assert.ok(await control.isDisabled(), 'a control that does nothing is disabled');
  }
  await page.close();
}

/** A question about a client's project: it reaches where the host keeps them, and no event holds a word of it. */
async function ask(page, origin) {
  await page.goto(`${origin}/docs/get-started/client-projects`);
  const form = page.locator('form:has(textarea[name="question"])');
  await form.scrollIntoViewIfNeeded();
  await arrived('docs:client_question_view');
  const question = { email: `${SECRET}@example.com`, question: `Our client ${SECRET} uses AWS.` };
  await form.getByLabel('Email for the reply').fill(question.email);
  await form.getByLabel('Your question').fill(question.question);
  // A choice is sent as its id, and none of the others is.
  await form.getByText('AWS', { exact: true }).click();
  // A correction made while the first request is pending would be lost on a successful reply.
  // Hold the response, check the controls, then fail once and retry through the real local route.
  const send = form.getByRole('button', { name: 'Send question' });
  const pending = Promise.withResolvers();
  await page.route(
    '**/ask.json',
    async (route) => {
      await pending.promise;
      await route.fulfill({ status: 502, json: { problem: 'unavailable' } });
    },
    { times: 1 },
  );
  await send.click();
  await form.getByRole('button', { name: 'Sending' }).waitFor();
  assert.equal(await form.locator('input:enabled, textarea:enabled, button:enabled').count(), 0);
  pending.resolve();
  await form.getByText('Not sent.').waitFor();
  assert.equal(await form.getByLabel('Email for the reply').inputValue(), question.email);
  assert.equal(await form.getByLabel('Your question').inputValue(), question.question);
  assert.equal(await form.locator('input[type=checkbox]:checked:enabled').count(), 1);
  assert.equal(await form.locator('input[type=email]:enabled, textarea:enabled').count(), 2);
  await send.click();
  await until('the question to be received', () => questions.length > 0);
  await page.getByText('Sent. We will reply').waitFor();
  assert.deepEqual(questions, [{ ...question, locale: 'en', stack: ['aws'] }]);
  await until('the send to be counted', () =>
    events().some(
      ({ event, properties }) =>
        event === 'docs:client_question_send' && properties.is_success === true,
    ),
  );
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
      // The first request compiles the docs on a cold dev server.
      timeout: START_MS,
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
    // Clicked again until one counts: a click is dead only when nothing on the page changes in the
    // 2.5 seconds after it, and the page can still be changing after the errors above.
    let clickedAt = 0;
    await until(
      '$dead_click',
      async () => {
        if (Date.now() - clickedAt > DEAD_CLICK_MS) {
          clickedAt = Date.now();
          await page.click('#nothing');
        }
        return names().includes('$dead_click');
      },
      DEAD_CLICK_MS * 4,
    );
    await arrived('$$heatmap');
    await arrived('$web_vitals');

    await withoutScript(browser, origin);
    // Before the hand-off, whose last click leaves the browser asking a question of its own.
    await ask(page, origin);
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
await new Promise((resolve) => mailbox.listen(0, '127.0.0.1', resolve));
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
      CLIENT_QUESTIONS_URL: `http://127.0.0.1:${mailbox.address().port}/`,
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
  mailbox.closeAllConnections();
  mailbox.close();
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
assert.equal(claude.prompt_title, 'Make this Upwind project deploy on Vercel');
assert.equal(cursor.agent_name, 'cursor');
assert.equal(docs.agent_name, 'codex');
assert.equal(docs.prompt_title, 'Make this Upwind project deploy on Vercel');
const copies = all.filter(({ event }) => event === 'landing:agent_prompt_copy');
assert.deepEqual(
  copies.map(({ properties }) => properties.is_success),
  [true, true, true, false, false],
);
assert.deepEqual(
  copies.map(({ properties }) => properties.prompt_source),
  ['hero', 'example_report', 'agents', 'agents', 'hero'],
);
assert.equal(copies[1].properties.example_name, 'failure');
assert.ok(
  all.some(({ event, $set }) => event === '$set' && $set?.$internal_or_test_user === true) ||
    all.some(({ properties }) => properties.$set?.$internal_or_test_user === true),
  'a visitor on this machine is marked as internal',
);
console.log(
  `analytics: ${all.length} events of ${names().length} kinds, none with a visitor's text`,
);
