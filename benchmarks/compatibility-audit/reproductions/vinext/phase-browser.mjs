// Same application as the GET probes, hydration measured separately.
// Non-persistent contexts and loopback server only.
import { spawn } from 'node:child_process';
import { readFileSync, openSync, closeSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';

const { chromium } = await import(process.env.NEXT_FORM_PLAYWRIGHT);
const mode = process.argv[2];
if (!['next', 'data-cache', 'static-assets'].includes(mode)) throw new Error('unknown profile');
process.chdir(mode);
const native = mode === 'next';
const port = '36795';
const output = openSync('phase-browser.log', 'w');
const server = spawn(
  native ? 'node_modules/.bin/next' : 'node_modules/.bin/vite',
  native
    ? ['start', '-H', '127.0.0.1', '-p', port]
    : ['preview', '--host', '127.0.0.1', '--port', port, '--strictPort'],
  {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'production',
      CI: '1',
      NEXT_TELEMETRY_DISABLED: '1',
      WRANGLER_SEND_METRICS: 'false',
      CLOUDFLARE_CF_FETCH_ENABLED: 'false',
      NEXT_DEPLOYMENT_ID: 'independent-audit',
      RAYON_NUM_THREADS: '2',
      UV_THREADPOOL_SIZE: '2',
    },
    detached: true,
    stdio: ['ignore', output, output],
  },
);
closeSync(output);
let browser;
try {
  for (let i = 0; ; i++) {
    await sleep(100);
    if (server.exitCode !== null || server.signalCode !== null || i === 1800)
      throw new Error('preview not ready');
    if (
      (native ? /Ready in/ : /Local:/).test(
        stripVTControlCharacters(readFileSync('phase-browser.log', 'utf8')),
      )
    )
      break;
  }
  const shell = join(
    process.env.HOME,
    '.cache/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-linux64/chrome-headless-shell',
  );
  browser = await chromium.launch(existsSync(shell) ? { executablePath: shell } : {});
  for (let round = 1; round <= 5; round++) {
    const page = await browser.newPage();
    const expected = 'fresh' + round;
    const result = { mode, round, version: browser.version() };
    try {
      const doc = await page.goto(
        'http://127.0.0.1:' + port + '/search/client/use?sentinel=' + expected,
        { timeout: 60000 },
      );
      result.status = doc.status();
      await page.waitForFunction(
        (value) => document.querySelector('#value')?.textContent === value,
        expected,
        { timeout: 15000 },
      );
      result.matched = true;
    } catch (error) {
      result.matched = false;
      result.error = error.name;
    }
    result.layout = await page.evaluate(() => document.querySelector('#layout')?.textContent ?? '');
    console.log(JSON.stringify(result));
    await page.close();
  }
} finally {
  if (browser) await browser.close();
  if (server.exitCode === null && server.signalCode === null) process.kill(-server.pid, 'SIGTERM');
}
