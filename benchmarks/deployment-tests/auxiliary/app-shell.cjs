// app-shell.cjs <origin>: reveals a link, which prefetches it, holds every later request for a page's data, and
// clicks another link of the same route. Says whether its shell shows before any answer, then lets them go.
const { chromium } = require('playwright');
(async () => {
  const origin = process.argv[2];
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const seen = [];
  let hold = false;
  const held = [];
  await page.route('**/*', async (route) => {
    const request = route.request();
    const rsc = request.headers()['rsc'] !== undefined || request.url().includes('_rsc');
    if (rsc)
      seen.push(
        `${hold ? 'held' : 'sent'} prefetch=${request.headers()['next-router-prefetch'] ?? request.headers()['x-vinext-prefetch'] ?? '-'} ${new URL(request.url()).pathname}`,
      );
    if (rsc && hold) {
      held.push(route);
      return;
    }
    await route.continue();
  });
  await page.goto(origin);
  await page.waitForTimeout(1500);
  await page.locator('input[data-link-accordion="/posts/1"]').click();
  await page.waitForTimeout(3000);
  hold = true;
  await page.locator('a[href="/posts/124"]').click();
  await page.waitForTimeout(1500);
  const shell = await page.locator('#shell').count();
  hold = false;
  for (const route of held) await route.continue();
  await page.waitForTimeout(3000);
  const param = await page.locator('#param-value').textContent().catch(String);
  console.log(
    origin,
    JSON.stringify({ shellBeforeAnyAnswer: shell > 0, afterwards: param, requests: seen }),
  );
  await browser.close();
})();
