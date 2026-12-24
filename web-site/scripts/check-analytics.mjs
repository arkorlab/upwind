/**
 * What the site's analytics really send, from a real browser running the real SDK: starts the site
 * under `upwind dev` with a PostHog of its own on this machine, does what a visitor does — with a
 * marked word in every place a visitor's text can be — and reads every byte that arrived.
 *
 *     node scripts/check-analytics.mjs
 *
 * Fails when the marked word is in any request, when a request was made that this site does not make
 * (a recording, a flags request, one to any other host), or when an event the site relies on did not arrive: a check that
 * nothing leaks passes trivially where nothing is sent.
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

/** What a visitor does, with `SECRET` in all of it. */
async function visit(origin) {
  const executablePath = process.env['CHROME_PATH'];
  const browser = await chromium.launch({
    ...(executablePath === undefined ? { channel: 'chrome' } : { executablePath }),
    // The SDK sends nothing for a browser that says it is automated. Said of the whole browser and
    // not of a page: a page's own override is gone by the time it unloads, and its last events with it.
    args: ['--disable-blink-features=AutomationControlled', `--user-agent=${USER_AGENT}`],
  });
  try {
    const context = await browser.newContext({ timezoneId: 'Asia/Tokyo' });
    context.on('request', (request) => addresses.push(request.url()));
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgentData', { get: () => undefined });
    });
    const page = await context.newPage();
    const query = `?repo=${SECRET}/app&token=${SECRET}&utm_source=newsletter&utm_campaign=https://${SECRET}.example&utm_content=${SECRET}&utm_term=${SECRET}`;
    await page.goto(`${origin}/docs/get-started/existing-app${query}#${SECRET}`, {
      referer: `https://github.com/${SECRET}/app?q=${SECRET}`,
    });
    await arrived('$pageview');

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

    await page.goto(`${origin}/docs/${SECRET}?x=${SECRET}`);
    await arrived('site:not_found_view');
    await page.goto('about:blank');
    await arrived('$pageleave');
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
}
assert.deepEqual(
  addresses.filter((address) => !address.startsWith(`${origin}/`)),
  [],
  'the browser asks no host but the site, which is what relays the analytics',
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
assert.ok(
  all.some(({ event, $set }) => event === '$set' && $set?.$internal_or_test_user === true) ||
    all.some(({ properties }) => properties.$set?.$internal_or_test_user === true),
  'a visitor on this machine is marked as internal',
);
console.log(
  `analytics: ${all.length} events of ${names().length} kinds, none with a visitor's text`,
);
