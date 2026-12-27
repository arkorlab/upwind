// Clicks the link in the layout, and prints where the focus is for the two seconds after it.
// Playwright and its Chromium have to be installed where Node.js finds them.
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch();
  for (let time = 1; time <= 5; time += 1) {
    const page = await browser.newPage();
    await page.goto(`${process.argv[2]}/`);
    await page.waitForTimeout(800);
    await page.click('a');
    const began = Date.now();
    const seen = [];
    while (Date.now() - began < 2000) {
      const focused = await page.evaluate(() => document.activeElement.tagName);
      if (seen.at(-1)?.focused !== focused) {
        seen.push({ focused, after: Date.now() - began });
      }
      await page.waitForTimeout(5);
    }
    console.log(
      `  click ${time}: ${seen.map(({ focused, after }) => `${focused} (${after} ms)`).join(', then ')}`,
    );
    await page.close();
  }
  await browser.close();
})();
