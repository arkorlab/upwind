// worker.cjs <origin>: does in a browser what each case of Next.js's Web Worker suite does, and says what the
// page came to, and how many requests below /_next/ carried the deployment's id.
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const origin = process.argv[2];
  for (const path of [
    'classic',
    'module',
    'string',
    'deployment-id',
    'wasm',
    'resvg',
    'shared',
    'png',
  ]) {
    const page = await browser.newPage();
    let without = 0;
    let withId = 0;
    const errors = [];
    page.on('request', (request) => {
      if (request.url().includes('/_next/')) {
        if (request.url().includes('dpl=')) withId += 1;
        else without += 1;
      }
    });
    page.on('pageerror', (error) => errors.push(String(error).slice(0, 160)));
    try {
      await page.goto(`${origin}/${path}`, { timeout: 15000 });
      await page.waitForTimeout(700);
      const buttons = await page.$$('button');
      if (buttons[0]) await buttons[0].click();
      await page.waitForTimeout(2500);
      const text = (await page.innerText('body')).replace(/\s+/g, ' ').slice(0, 200);
      const images = await page.$$eval('svg,img', (all) => all.length);
      console.log(path, '|', text, '| images', images, '| dpl', withId, 'without', without, errors);
    } catch (error) {
      console.log(path, 'ERR', String(error).slice(0, 200));
    }
    await page.close();
  }
  await browser.close();
})();
