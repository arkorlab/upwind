// When a person sees each part of `/` in a browser: the first animation frame in which the element is visible.
//   BASE=… node visible.mjs <label> [loads]
import { chromium } from '@playwright/test';
const [label, loads = '5'] = process.argv.slice(2);
const MARKS = ['cached-shell', 'cached-runtime', 'dynamic-fast', 'dynamic-slow'];
const browser = await chromium.launch();
const rows = [];
for (let i = 0; i <= Number(loads); i += 1) {
  const page = await browser.newPage();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 160));
  });
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
  await page.addInitScript((marks) => {
    const seen = (globalThis.__seen = {});
    const look = () => {
      for (const m of marks)
        if (
          seen[m] === undefined &&
          document.querySelector(`[data-bench="${m}"]`)?.checkVisibility()
        )
          seen[m] = Math.round(performance.now());
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, MARKS);
  const response = await page.goto(process.env.BASE + '/', { waitUntil: 'commit' });
  await page.waitForTimeout(2600);
  const raw = await response.text();
  rows.push({
    seen: await page.evaluate(() => globalThis.__seen),
    inDocument: MARKS.filter((m) => new RegExp(`data-bench="${m}"`).test(raw)),
    errors: [...new Set(errors)],
  });
  await page.close();
}
await browser.close();
const med = (l) => {
  const s = l.filter((v) => v !== undefined).sort((a, b) => a - b);
  return s.length
    ? `${s[Math.floor(s.length / 2)]} (${s[0]}-${s.at(-1)}, ${s.length}/${l.length})`
    : 'never';
};
const counted = rows.slice(1);
console.log(
  label,
  JSON.stringify({
    ...Object.fromEntries(MARKS.map((m) => [m, med(counted.map((r) => r.seen[m]))])),
    inDocument: counted.at(-1).inDocument,
    errors: counted.at(-1).errors,
  }),
);
