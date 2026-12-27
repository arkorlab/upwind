/**
 * Loads the home page in a real browser and uses it.
 *
 * The HTTP probes show that a document and its scripts are served. They do not show that the
 * scripts run: that the page hydrates, that a click reaches a client component, that the streamed
 * parts replace their fallbacks. This does, with Playwright's Chromium, and only in the preflight.
 * Where Playwright is missing, the requested check is skipped and the preflight is incomplete.
 */
import { createRequire } from 'node:module';

import { type FeatureResult, guarded, type ProbeContext } from './feature.ts';

const CLICK_ATTEMPTS = 40;
const CLICK_INTERVAL_MS = 250;
const NAVIGATION_TIMEOUT_MS = 30_000;
const STREAM_TIMEOUT_MS = 15_000;

interface Locator {
  click: (options?: { timeout?: number }) => Promise<void>;
  textContent: (options?: { timeout?: number }) => Promise<string | null>;
  count: () => Promise<number>;
  waitFor: (options?: { state?: string; timeout?: number }) => Promise<void>;
}

interface Page {
  goto: (url: string, options?: { waitUntil?: string; timeout?: number }) => Promise<unknown>;
  locator: (selector: string) => Locator;
  on: (
    event: string,
    listener: (payload: { message?: string; text?: () => string; type?: () => string }) => void,
  ) => void;
  waitForTimeout: (ms: number) => Promise<void>;
}

interface Browser {
  newPage: () => Promise<Page>;
  close: () => Promise<void>;
}

interface Playwright {
  chromium: { launch: () => Promise<Browser> };
}

function loadPlaywright(): Playwright | string {
  try {
    return createRequire(import.meta.url)('playwright') as Playwright;
  } catch (error) {
    return `Playwright is not installed (${(error as NodeJS.ErrnoException).code ?? 'load failed'})`;
  }
}

export async function probeHydration(context: ProbeContext): Promise<FeatureResult> {
  const playwright = loadPlaywright();
  if (typeof playwright === 'string') {
    return {
      feature: 'hydration',
      title: 'The page hydrates in a browser',
      ok: false,
      skipped: playwright,
      checks: [],
      evidence: {},
    };
  }
  return guarded('hydration', 'The page hydrates in a browser', async (record) => {
    const browser = await playwright.chromium.launch();
    try {
      const page = await browser.newPage();
      const pageErrors: string[] = [];
      const consoleErrors: string[] = [];
      page.on('pageerror', (error) => {
        pageErrors.push(error.message ?? String(error));
      });
      page.on('console', (message) => {
        if (message.type?.() === 'error') {
          consoleErrors.push(message.text?.() ?? '');
        }
      });
      await page.goto(`${context.baseUrl}/`, { waitUntil: 'load', timeout: NAVIGATION_TIMEOUT_MS });
      const counter = page.locator('[data-bench="counter"]');
      let label = await counter.textContent({ timeout: NAVIGATION_TIMEOUT_MS });
      record.check(
        'the counter is rendered at zero',
        label === 'Clicked 0 times',
        `button says ${JSON.stringify(label)}`,
      );
      // A click before hydration reaches no handler, so the button is pressed until it answers.
      let attempts = 0;
      while (attempts < CLICK_ATTEMPTS && !/^Clicked [1-9]\d* times$/u.test(label ?? '')) {
        await counter.click({ timeout: NAVIGATION_TIMEOUT_MS });
        await page.waitForTimeout(CLICK_INTERVAL_MS);
        label = await counter.textContent();
        attempts += 1;
      }
      record.check(
        'a click reaches the client component',
        /^Clicked [1-9]\d* times$/u.test(label ?? ''),
        `after ${attempts} clicks the button says ${JSON.stringify(label)}`,
      );
      if (context.fixtureDir.endsWith('cache-components')) {
        const slow = page.locator('main > p [data-bench="dynamic-slow"]');
        let revealed = true;
        try {
          await slow.waitFor({ state: 'visible', timeout: STREAM_TIMEOUT_MS });
        } catch {
          revealed = false;
        }
        const fallbacks = await page.locator('[data-bench="fallback-slow"]').count();
        record.check(
          'the streamed slow part replaces its fallback in the page',
          revealed && fallbacks === 0,
          `slow part ${revealed ? 'visible' : 'never visible'}, ${fallbacks} fallback elements left`,
        );
      }
      record.note('pageErrors', pageErrors);
      record.note('consoleErrors', consoleErrors);
      const reactErrors = consoleErrors.filter((text) => /react error|hydrat/iu.test(text));
      record.check(
        'no uncaught error and no React error in the page',
        pageErrors.length === 0 && reactErrors.length === 0,
        pageErrors.length + reactErrors.length === 0
          ? `${consoleErrors.length} other console errors`
          : [...pageErrors, ...reactErrors].join(' | ').slice(0, 500),
      );
    } finally {
      await browser.close();
    }
  });
}
