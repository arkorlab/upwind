// Browser control. Observe request and response metadata without intercepting,
// overriding or delaying the application's requests. Keep Playwright outside
// the app tree, and save only selected non-secret trace fields.
import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

function signature(response) {
  const url = new URL(response.url());
  if (url.pathname !== '/search') return null;
  const headers = response.request().headers();
  return {
    path: url.pathname,
    query: url.searchParams.get('query'),
    rsc: headers.rsc ?? null,
    next: headers['next-router-prefetch'] ?? null,
    mode: headers['x-vinext-rsc-render-mode'] ?? null,
    status: response.status(),
  };
}

function matches(signal, wait) {
  return (
    signal &&
    (signal.next === '1' ||
      (wait === 'both' && signal.rsc === '1' && signal.mode === 'prefetch-loading-shell'))
  );
}

// Match the hydration decision in Next's test/lib/next-webdriver.ts, including
// the "not a Next page" early return and the ten second fallback.
function hydrated() {
  return new Promise((resolve) => {
    if (
      !document.documentElement.innerHTML.includes('__NEXT_DATA__') &&
      typeof window.next?.version === 'undefined'
    )
      return resolve('no-marker');
    if (window.__NEXT_HYDRATED) return resolve('ready');
    const timeout = setTimeout(() => resolve('timeout'), 10000);
    window.__NEXT_HYDRATED_CB = () => {
      clearTimeout(timeout);
      resolve('callback');
    };
  });
}

async function once(browser, base, wait, repeat) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  const start = performance.now();
  const ms = () => Math.round(performance.now() - start);
  const trace = { repeat, wait, responses: [] };
  let stage = 'load';
  try {
    page.on('response', (response) => {
      const signal = signature(response);
      if (signal) trace.responses.push({ ms: ms(), ...signal });
    });
    const match =
      wait === 'none'
        ? null
        : page.waitForResponse((response) => !!matches(signature(response), wait), {
            timeout: 60000,
          });
    match?.catch(() => {});
    await page.goto(base + '/forms/basic');
    trace.hydrated = await page.evaluate(hydrated);
    await page.evaluate(() => {
      window.__MPA_NAV_ID = 'vinext-control';
    });
    stage = 'fill';
    await page.locator('input[name="query"]').fill('my search');
    const submit = page.locator('[type="submit"]');
    await submit.waitFor();
    trace.inputReady = ms();
    if (match) {
      stage = 'waitForResponse';
      const response = await match;
      stage = 'validate';
      trace.ok = response.ok();
      trace.finished = (await response.finished()) === null;
      if (!trace.ok || !trace.finished) throw new Error('invalid prefetch response');
      stage = 'networkidle';
      await page.waitForLoadState('networkidle');
    }
    stage = 'click';
    trace.click = ms();
    await submit.click();
    stage = 'loading';
    try {
      await page.locator('#loading').waitFor({ state: 'visible', timeout: 5000 });
      trace.loading = ms();
    } catch (error) {
      if (error.name !== 'TimeoutError') throw error;
      trace.loading = null;
    }
    stage = 'result';
    const results = page.locator('#search-results');
    await results.waitFor();
    trace.result = ms();
    trace.query = await results.textContent();
    trace.soft = await page.evaluate(() => window.__MPA_NAV_ID === 'vinext-control');
    trace.outcome =
      trace.loading !== null && trace.soft && /query: "my search"/.test(trace.query)
        ? 'observed'
        : 'mismatch';
  } catch (error) {
    trace.outcome = stage + '-' + error.name;
    trace.ended = ms();
  } finally {
    await context.close();
  }
  return trace;
}

export async function traceForm(base) {
  const { chromium } = await import(process.env.NEXT_FORM_PLAYWRIGHT);
  const preinstalled = join(
    process.env.HOME,
    '.cache/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-linux64/chrome-headless-shell',
  );
  const browser = await chromium.launch(
    existsSync(preinstalled) ? { executablePath: preinstalled } : {},
  );
  const output = { chromium: browser.version(), rows: [] };
  const file = join(process.cwd(), 'form.jsonl');
  try {
    const variants = ['none', 'both', 'historical'];
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < 3; j++) {
        const row = await once(browser, base, variants[(i + j) % 3], i + 1);
        output.rows.push(row);
        appendFileSync(file, JSON.stringify(row) + '\n');
      }
    }
  } finally {
    await browser.close();
  }
  return output;
}
