/**
 * After a tag's revalidation, which of the two changes: the document the server sends, or what a
 * browser ends up showing? OpenNext's own e2e reads the second, the benchmark's probe the first.
 *
 *   BASE=http://localhost:… node document-or-browser.mjs <label> <fixture|e2e> <trials>
 *
 * `fixture` is benchmarks/build-comparison's cache-components page; `e2e` is the page of OpenNext's
 * examples/e2e/cache-components that `prerendered-revalidation.test.ts` reads. Needs
 * `@playwright/test` and a Chromium (PLAYWRIGHT_BROWSERS_PATH), so run it where that is installed.
 */
import { chromium } from '@playwright/test';

const PAGES = {
  fixture: {
    path: '/',
    method: 'POST',
    revalidate: '/api/revalidate?tag=bench-shell',
    cached: 'data-bench="cached-shell"',
    dynamic: 'data-bench="dynamic-slow"',
  },
  e2e: {
    path: '/use-cache/prerendered/route-handler',
    method: 'GET',
    revalidate: '/api/revalidate-stale?id=route-handler',
    cached: 'data-testid="prerendered-value"',
    dynamic: 'data-testid="prerendered-dynamic"',
  },
};
const POLLS = 15;
const [label, which, trials] = process.argv.slice(2);
const { path, method, revalidate, cached, dynamic } = PAGES[which];
const base = process.env.BASE;
const browser = await chromium.launch();

async function look() {
  const page = await browser.newPage();
  const response = await page.goto(base + path);
  const document = await response.text();
  await page
    .locator(`[${dynamic}]`)
    .waitFor({ state: 'visible', timeout: 5000 })
    .catch(() => {});
  const shown = await page.locator(`[${cached}]`).textContent();
  await page.close();
  const value = new RegExp(`${cached}[^>]*>((?:[^<]|<!-- -->)*)<`, 'u')
    .exec(document)?.[1]
    .replaceAll('<!-- -->', '');
  return { document: value, browser: shown, dynamicPartInDocument: document.includes(dynamic) };
}

console.log(label, 'before', JSON.stringify(await look()));
for (let trial = 1; trial <= Number(trials); trial += 1) {
  const before = await look();
  await fetch(base + revalidate, { method });
  const changed = {};
  for (let poll = 1; poll <= POLLS && !(changed.document && changed.browser); poll += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 1000);
    });
    const now = await look();
    for (const side of ['document', 'browser'])
      if (now[side] !== before[side]) changed[side] ??= poll;
  }
  console.log(
    label,
    `trial ${trial}: the document changed at poll ${changed.document ?? 'never'}, the browser at ${changed.browser ?? 'never'}`,
  );
}
await browser.close();
