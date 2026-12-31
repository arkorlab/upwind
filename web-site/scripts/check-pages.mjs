/**
 * What the built pages do in a real browser where a unit test cannot say: where things stand at the
 * widths between a phone and a desk, and what a copy does when the clipboard is slow or refuses.
 *
 *     pnpm build && node scripts/check-pages.mjs
 *
 * Serves the build with `upwind preview` on this machine and asks nothing outside it. The clipboard
 * is a stand-in that can be told to wait or to refuse. Each case is here because the page once got
 * it wrong, and says how in its name; a case that fails is printed with what was measured.
 *
 * The browser is the machine's own Chrome, or the one `CHROME_PATH` names.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright-core';

import { wallOf } from '../src/brand/upwind/card.ts';
import { THEME_CHANGED, THEME_STORAGE_KEY } from '../src/components/docs/theme.ts';
import { CHECK_COPY } from '../src/content/check.ts';
import { PEOPLE } from '../src/content/community.ts';
import { avatarPath } from '../src/lib/community.ts';
import { docsChrome } from '../src/lib/docs/chrome.ts';

const SITE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// The cold local stack stages all page bodies before it listens. On a shared runner this can
// take over a minute. Bound the HTTP probe itself as well as the time between attempts.
const START_MS = 180_000;
const LOCALES = ['ja', 'en'];

async function freePort() {
  const probe = createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/** A clipboard that does as `window.clipboardDoes` says: `'wait'` (until `window.refuse()`), `'refuse'`, or take it. */
function standInClipboard() {
  window.writes = [];
  const answer = (text) => {
    window.writes.push(text);
    if (window.clipboardDoes === 'wait') {
      return new Promise((_resolve, reject) => {
        window.refuse = () => reject(new DOMException('refused', 'NotAllowedError'));
      });
    }
    return window.clipboardDoes === 'refuse'
      ? Promise.reject(new DOMException('refused', 'NotAllowedError'))
      : Promise.resolve();
  };
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: answer,
      write: async ([item]) => answer(await (await item.getType('text/plain')).text()),
    },
  });
}

let failed = 0;
async function check(name, action) {
  try {
    await action();
    console.log(`ok    ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL  ${name}\n      ${String(error.message).split('\n').join('\n      ')}`);
  }
}

async function run(origin) {
  const executablePath = process.env['CHROME_PATH'];
  const browser = await chromium.launch(
    executablePath === undefined ? { channel: 'chrome' } : { executablePath },
  );

  /** A page of the site at a width, with the stand-in clipboard, handed to `action`. */
  async function on(url, width, action, { height = 1000, css } = {}) {
    const context = await browser.newContext({
      viewport: { width, height },
      colorScheme: 'light',
      locale: url.startsWith('/ja') ? 'ja' : 'en-US',
    });
    // Nothing but this machine: the landing page's one outside picture, and analytics, are not asked.
    await context.route(
      (address) => address.origin !== origin,
      (route) => route.abort(),
    );
    await context.addInitScript(standInClipboard);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      await page.goto(origin + url);
      if (css !== undefined) {
        await page.addStyleTag({ content: css });
      }
      // The Japanese face is asked for by the page's script. Before its stylesheet is there,
      // `fonts.ready` is about the other faces: a button measured then grew when this one arrived.
      if (/^\/ja(?:\/|$)/u.test(url)) {
        await page.waitForFunction(() =>
          [...document.fonts].some(({ family }) => family.includes('Noto Sans JP')),
        );
        // Laying the page out in it is what asks for its files.
        await page.evaluate(() => document.body.getBoundingClientRect().height);
      }
      await page.evaluate(() => document.fonts.ready);
      // Until the page's script runs: the picker's choices are disabled before it does.
      if (/^\/(?:ja|en)$/u.test(url)) {
        await page.locator('#agents input:enabled').first().waitFor({ state: 'attached' });
      } else {
        await page.waitForTimeout(400);
      }
      await action(page, context);
      assert.deepEqual(errors, [], 'the page threw');
    } finally {
      await context.close();
    }
  }

  const scrollsSideways = (page) =>
    page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );

  try {
    // 01: `constructor` is a key every object answers to; looking a synonym up by it threw in render.
    for (const locale of LOCALES) {
      await check(`${locale}: searching the docs for "constructor" leaves the page standing`, () =>
        on(`/${locale}/docs`, 1280, async (page) => {
          await page.locator('header button[aria-haspopup="dialog"]:visible').first().click();
          const dialog = page.locator('dialog[open]:has(input[type="search"])');
          const input = dialog.getByRole('combobox');
          const result = dialog.locator('#docs-search-results [role="option"] a').first();
          for (const query of ['deploy', 'constructor', 'Durable Object constructor', 'deploy']) {
            await input.fill(query);
            // The hidden navigation dialog has links even when the search index failed to load.
            if (query === 'deploy') {
              await result.waitFor({ state: 'visible', timeout: 5000 });
            }
            assert.ok(await input.isVisible(), `the dialog is gone after "${query}"`);
          }
          assert.ok(await page.locator('#content h1').count(), 'the page is gone');
        }),
      );
    }

    // 02: the first field's check grows with what it shows; the step under it once did not move.
    for (const locale of LOCALES) {
      for (const width of [1024, 1100, 1199, 1200, 1250, 1280, 1440]) {
        await check(`${locale} ${width}px: the check never runs into the comparison`, () =>
          on(`/${locale}`, width, async (page) => {
            const over = () =>
              page.evaluate(() => {
                const intro = document.querySelector('#check').parentElement;
                const proof = document.querySelector('#proof');
                // Even without a vertical collision a line can reach past the curved edge.
                // On wide pages check each line's right edge in the SVG's own coordinates.
                const field = document.querySelector(
                  'main > div > svg[preserveAspectRatio="none"] > path',
                );
                if (field.getBoundingClientRect().width > 0) {
                  const inverse = field.getScreenCTM().inverse();
                  const range = document.createRange();
                  for (const block of [intro, proof]) {
                    const text = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
                    for (let node = text.nextNode(); node; node = text.nextNode()) {
                      if (
                        !node.textContent.trim() ||
                        node.parentElement.closest('svg,.sr-only,button,pre')
                      )
                        continue;
                      range.selectNodeContents(node);
                      for (const rect of range.getClientRects()) {
                        if (!rect.width || !rect.height) continue;
                        const end = new DOMPoint(rect.right - 1, rect.top + rect.height / 2);
                        if (!field.isPointInFill(end.matrixTransform(inverse))) {
                          throw new Error(
                            `outside the field at x=${Math.round(rect.right)}: ${node.textContent.trim()}`,
                          );
                        }
                      }
                    }
                  }
                }
                return Math.round(
                  intro.getBoundingClientRect().bottom - proof.getBoundingClientRect().top,
                );
              });
            const copy = page.locator('#check [data-check-copy]');
            const mode = page.locator('#check [data-check-switch]');
            const seen = { rest: await over() };
            await copy.click();
            await page.waitForTimeout(250);
            seen.copied = await over();
            await mode.click();
            await page.locator('[data-check-panel="cli"]').waitFor();
            seen.cli = await over();
            await copy.click();
            await page.waitForTimeout(250);
            seen.cliCopied = await over();
            await page.locator('#check [data-check-inspect]').click();
            seen.inspect = await over();
            await page.locator('#check [data-check-inspect]').click();
            await page.evaluate(() => {
              window.clipboardDoes = 'refuse';
            });
            await copy.click();
            await page.waitForTimeout(250);
            seen.cliRefused = await over();
            const feedback = page.locator('#check [data-check-says]');
            assert.equal(await feedback.textContent(), CHECK_COPY[locale].cliRefused);
            await mode.click();
            await copy.click();
            await page.waitForTimeout(250);
            seen.refused = await over();
            assert.equal(await feedback.textContent(), CHECK_COPY[locale].refused);
            assert.notEqual(CHECK_COPY[locale].refused, CHECK_COPY[locale].cliRefused);
            assert.ok(
              Math.max(...Object.values(seen)) <= 0,
              `overlap in px: ${JSON.stringify(seen)}`,
            );
            assert.ok((await scrollsSideways(page)) <= 0, 'the page scrolls sideways');
          }),
        );
      }
    }

    // 15: a scrollbar that takes room makes the page narrower than the window. The header went by
    // the window and the fields by the page, so for 15px of widths the mark was white on paper.
    for (const width of [1024, 1205, 1215, 1280]) {
      await check(`ja ${width}px with a 15px scrollbar: the mark stands on the field`, () =>
        on(
          '/ja',
          width,
          async (page) => {
            const seen = await page.evaluate(() => {
              const mark = document.querySelector(
                'header[data-track-placement="header"] a[href^="/"]',
              );
              const wrap = mark.closest('header').parentElement;
              let behind = 'none';
              for (let at = mark; at !== wrap.parentElement; at = at.parentElement) {
                const colour = getComputedStyle(at).backgroundColor;
                if (!/rgba\(.*, 0\)$|transparent/u.test(colour)) {
                  behind = colour;
                  break;
                }
              }
              const field = document.querySelector('main svg[preserveAspectRatio="none"]');
              return {
                page: wrap.parentElement.clientWidth,
                behind,
                fieldDrawn: getComputedStyle(field).display !== 'none',
                mark: getComputedStyle(mark).color,
              };
            });
            assert.ok(seen.page < width, `no scrollbar took room: ${JSON.stringify(seen)}`);
            assert.ok(
              seen.fieldDrawn ? seen.behind === 'none' : seen.behind !== 'none',
              `the mark has no field behind it: ${JSON.stringify(seen)}`,
            );
            assert.notEqual(seen.behind, seen.mark);
          },
          // A headless browser's scrollbar takes no room: the same 15px, taken from the page's side.
          { css: 'body{margin-right:15px}' },
        ),
      );
    }

    // A refused copy selects the text for the reader to copy by hand: on the field the selection
    // was the field's own two colours, and showed nothing.
    await check('en: text selected in the check panel does not take the colours around it', () =>
      on('/en', 1280, async (page) => {
        const seen = await page.evaluate(() => {
          const text = [...document.querySelectorAll('#check *')].find(
            (element) => element.children.length === 0 && element.textContent.includes('SKILL.md'),
          );
          const selection = getComputedStyle(text, '::selection');
          return {
            selected: selection.backgroundColor,
            text: getComputedStyle(text).color,
            selectedText: selection.color,
          };
        });
        assert.equal(seen.selected, seen.text, JSON.stringify(seen));
        assert.notEqual(seen.selectedText, seen.text, JSON.stringify(seen));
      }),
    );

    // The switch lay over the line that opens the prompt once a reader doubled the text.
    for (const locale of ['', '/ja']) {
      await check(
        `${locale || '/en'} 320px, text at 200%: the fold and the switch keep apart`,
        () =>
          on(locale || '/', 320, async (page) => {
            await page.addStyleTag({ content: 'html { font-size: 200% }' });
            const apart = await page.evaluate(() => {
              const fold = document
                .querySelector('#check [data-check-prompt] summary')
                .getBoundingClientRect();
              const other = document
                .querySelector('#check [data-check-switch]')
                .getBoundingClientRect();
              return (
                fold.right <= other.left || fold.top >= other.bottom || fold.bottom <= other.top
              );
            });
            assert.equal(apart, true);
            // The label of the button ran out of both its sides.
            const inside = await page
              .locator('#check [data-check-copy]')
              .evaluate((button) => button.scrollWidth <= button.clientWidth);
            assert.equal(inside, true);
          }),
      );
    }

    // The landing page's first prompt stood open above its button, and was what a phone showed first.
    await check(
      'ja 390px: the first prompt is folded, and a refused copy opens and selects it',
      () =>
        on('/ja', 390, async (page) => {
          const state = () =>
            page.evaluate(() => {
              const fold = document.querySelector('#check [data-check-prompt]');
              const text = fold.querySelector('pre');
              return {
                open: fold.open,
                shown: text.checkVisibility(),
                selected: getSelection().toString() === text.textContent,
              };
            });
          assert.deepEqual(await state(), { open: false, shown: false, selected: false });
          await page.locator('#check [data-check-prompt] summary').click();
          assert.deepEqual(await state(), { open: true, shown: true, selected: false });
          await page.locator('#check [data-check-prompt] summary').click();
          await page.evaluate(() => {
            window.clipboardDoes = 'refuse';
          });
          await page.locator('#check [data-check-copy]').click();
          await page.waitForTimeout(450);
          assert.deepEqual(await state(), { open: true, shown: true, selected: true });
          // The commands are read before they are run: they are never folded.
          await page.locator('#check [data-check-switch]').click();
          await page.locator('[data-check-panel="cli"]').waitFor();
          assert.equal(await page.locator('#check [data-check-prompt]').count(), 0);
          assert.equal(await page.locator('#check [data-check-text]').isVisible(), true);
          // The switch is another button in each mode: the focus goes with it, both ways.
          const onSwitch = () =>
            page.evaluate(() => document.activeElement?.matches('#check [data-check-switch]'));
          assert.equal(await onSwitch(), true);
          await page.keyboard.press('Enter');
          await page.locator('[data-check-panel="prompt"]').waitFor();
          assert.equal(await onSwitch(), true);
        }),
    );

    // The example report: a dialog that keeps the page where it was, and never wider than the window.
    for (const [locale, width] of [
      ['en', 320],
      ['ja', 320],
      ['en', 1280],
      ['ja', 1280],
    ]) {
      await check(`${locale} ${width}px: the example report opens, reads and closes in place`, () =>
        on(`/${locale}`, width, async (page) => {
          const trigger = page.locator('#check button[aria-haspopup="dialog"]');
          await trigger.scrollIntoViewIfNeeded();
          await page.evaluate(() => scrollBy(0, 40));
          const before = await page.evaluate(() => scrollY);
          await trigger.focus();
          await page.keyboard.press('Enter');
          const dialog = page.locator('#check dialog');
          await dialog.waitFor();
          assert.equal(
            await page.evaluate(() => document.activeElement.closest('dialog') !== null),
            true,
          );
          for (const name of [1, 0]) {
            await dialog.locator('button[aria-pressed]').nth(name).click();
            for (const summary of await dialog.locator('summary').all()) {
              if (await summary.isVisible()) {
                await summary.click();
              }
            }
            const wide = await dialog.evaluate((element) =>
              [element, ...element.querySelectorAll('div, pre')]
                .filter((box) => box.scrollWidth > box.clientWidth + 1 && box.clientWidth > 0)
                .map((box) => box.className),
            );
            assert.deepEqual(wide, []);
          }
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'hidden' });
          assert.equal(await page.evaluate(() => scrollY), before);
          assert.equal(
            await page.evaluate(() => document.activeElement.getAttribute('aria-haspopup')),
            'dialog',
          );
        }),
      );
    }

    // The close button is white, and the paper under it was white too once the sheet was scrolled.
    for (const [width, height] of [
      [375, 667],
      [844, 390],
    ]) {
      await check(
        `ja ${width}x${height}: the results keep the field behind their close button`,
        () =>
          on('/ja', width, async (page) => {
            await page.setViewportSize({ width, height });
            await page.locator('#check button[aria-haspopup="dialog"]').click();
            const seen = await page.locator('#check dialog').evaluate((dialog) => {
              const title = document.getElementById(dialog.getAttribute('aria-labelledby'));
              const bar = title.parentElement;
              bar.parentElement.scrollTop = bar.parentElement.scrollHeight;
              const close = [...dialog.children].find((child) => child.matches('button'));
              const box = close.getBoundingClientRect();
              const under = document
                .elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2)
                .filter((element) => !close.contains(element));
              return { scrolled: bar.parentElement.scrollTop, onBar: under[0] === bar };
            });
            assert.ok(seen.scrolled > 0, JSON.stringify(seen));
            assert.ok(seen.onBar, JSON.stringify(seen));
          }),
      );
    }

    // The prompt in the results' foot, which does not scroll: opened, it was taller than the dialog.
    for (const [width, height] of [
      [375, 667],
      [960, 600],
      [1280, 640],
    ]) {
      await check(`ja ${width}x${height}: the results' prompt opens inside the window`, () =>
        on('/ja', width, async (page) => {
          await page.setViewportSize({ width, height });
          await page.locator('#check button[aria-haspopup="dialog"]').click();
          const foot = page.locator('#check dialog details:has(> pre[id$="prompt"])');
          await foot.locator('summary').click();
          const seen = await foot.evaluate((details) => {
            const panel = details.parentElement.parentElement;
            const text = details.querySelector('pre');
            text.scrollTop = text.scrollHeight;
            return {
              top: panel.getBoundingClientRect().top,
              bottom: panel.getBoundingClientRect().bottom,
              end: Math.round(text.scrollHeight - text.clientHeight - text.scrollTop),
            };
          });
          assert.ok(seen.top >= 0 && seen.bottom <= height + 1, JSON.stringify(seen));
          assert.ok(seen.end <= 1, JSON.stringify(seen));
        }),
      );
    }

    // The strip behind a phone's clock is the body's colour in Safari, and was white over the black page.
    for (const scheme of ['light', 'dark']) {
      await check(
        `ja 402px, ${scheme}: the field is behind the page, and paper under its text`,
        () =>
          on('/ja', 402, async (page) => {
            await page.emulateMedia({ colorScheme: scheme });
            const seen = await page.evaluate(() => {
              const ground = (selector, part) =>
                getComputedStyle(document.querySelector(selector), part).backgroundColor;
              return {
                body: ground('body'),
                field: ground('section[data-track-section="hero"]', '::before'),
                paper: ground('[data-opens-on-field]'),
                token: (() => {
                  const probe = document.body.appendChild(document.createElement('i'));
                  probe.style.backgroundColor = 'var(--color-bg)';
                  return getComputedStyle(probe).backgroundColor;
                })(),
              };
            });
            assert.equal(seen.body, seen.field);
            assert.equal(seen.paper, seen.token);
            assert.notEqual(seen.paper, seen.field);
          }),
      );
    }

    // The repository's mark and its stars joined the bar, which broke into two lines on a phone.
    for (const [locale, width] of [
      ['en', 320],
      ['en', 402],
      ['en', 390],
      ['ja', 320],
      ['ja', 375],
      ['ja', 390],
      ['ja', 402],
    ]) {
      await check(`${locale} ${width}px: the bar with the repository in it is one line`, () =>
        on(`/${locale}`, width, async (page) => {
          const seen = await page.evaluate(() => {
            const bar = document.querySelector('header');
            const tops = [...bar.querySelectorAll('nav > *, :scope > a:not(.sr-only)')]
              .filter((item) => item.getClientRects().length > 0)
              .map((item) => {
                const box = item.getBoundingClientRect();
                return Math.round(box.top + box.height / 2);
              });
            const link = bar.querySelector('a[href^="https://github.com/"]');
            return {
              lines: new Set(tops).size,
              shown: link.getClientRects().length > 0,
              named: link.getAttribute('aria-label').startsWith('GitHub'),
              wide: document.documentElement.scrollWidth > innerWidth,
            };
          });
          assert.deepEqual(seen, { lines: 1, shown: true, named: true, wide: false });
        }),
      );
    }

    // A prompt that makes an app was said to need "your app open", when there is none yet.
    await check('en: the prompt for a new app does not ask for an app to be open', () =>
      on('/en', 1280, async (page) => {
        const said = async () =>
          (await page.locator('#agents p[aria-live]').last().textContent()) ?? '';
        await page.locator('#agents button').first().click();
        await page.waitForTimeout(300);
        assert.match(await said(), /your app open/u);
        await page.locator('#agents label').last().click();
        await page.locator('#agents button').first().click();
        await page.waitForTimeout(300);
        assert.doesNotMatch(await said(), /your app/u);
        assert.notEqual(await said(), '');
      }),
    );

    // 03: a refusal that arrives after the reader chose another goal is about a prompt no longer shown.
    await check('ja: a late refusal does not open or select the prompt of another goal', () =>
      on('/ja', 1280, async (page) => {
        await page.evaluate(() => {
          window.clipboardDoes = 'wait';
        });
        await page.locator('#agents button').first().click();
        await page.waitForFunction(() => typeof window.refuse === 'function');
        await page.locator('#agents label').last().click();
        await page.waitForFunction(
          () => document.querySelector('#agents pre').textContent !== window.writes[0],
        );
        await page.evaluate(() => window.refuse());
        await page.waitForTimeout(450);
        const seen = await page.evaluate(() => ({
          opened: document.querySelector('#agents details').open,
          selected: getSelection().toString() !== '',
          focused: document.activeElement === document.querySelector('#agents pre'),
        }));
        assert.deepEqual(seen, { opened: false, selected: false, focused: false });
      }),
    );
    await check('ja: a refusal for the goal still chosen opens and selects its prompt', () =>
      on('/ja', 1280, async (page) => {
        await page.evaluate(() => {
          window.clipboardDoes = 'refuse';
        });
        await page.locator('#agents button').first().click();
        await page.waitForTimeout(450);
        const seen = await page.evaluate(() => ({
          opened: document.querySelector('#agents details').open,
          selected: getSelection().toString() === window.writes[0],
        }));
        assert.deepEqual(seen, { opened: true, selected: true });
      }),
    );

    // 04: the refusal was said inside the button, which left the command no width: a letter a line.
    for (const locale of LOCALES) {
      for (const width of [320, 375]) {
        for (const section of ['#supported', 'section[data-track-section="start"]']) {
          await check(
            `${locale} ${width}px ${section}: a refused command stays readable, and is selected`,
            () =>
              on(`/${locale}`, width, async (page) => {
                await page.evaluate(() => {
                  window.clipboardDoes = 'refuse';
                });
                const button = page.locator(`${section} button`).first();
                const before = (await button.boundingBox()).height;
                await button.click();
                await page.waitForFunction(() => window.writes.length === 1);
                await page.waitForTimeout(300);
                const seen = await page.evaluate(
                  (within) => ({
                    selected: getSelection().toString(),
                    said: document.querySelector(`${within} [role="status"]`)?.textContent ?? '',
                    saidWidth:
                      document.querySelector(`${within} [role="status"]`)?.getBoundingClientRect()
                        .width ?? 0,
                  }),
                  section,
                );
                const after = (await button.boundingBox()).height;
                assert.equal(seen.selected, await page.evaluate(() => window.writes[0]));
                assert.ok(!seen.selected.startsWith('$'), 'the prompt sign is selected too');
                assert.ok(after <= before + 1, `the button grew from ${before}px to ${after}px`);
                assert.ok(
                  seen.said !== '' && seen.saidWidth > 100,
                  `nothing said: ${JSON.stringify(seen)}`,
                );
                assert.ok(seen.saidWidth <= width, 'the message is wider than the screen');
              }),
          );
        }
      }
    }
    for (const locale of LOCALES) {
      await check(`${locale} 320px: a refused prompt in the docs does not widen the page`, () =>
        on(`/${locale}/docs/get-started/client-projects`, 320, async (page) => {
          await page.evaluate(() => {
            window.clipboardDoes = 'refuse';
          });
          await page.locator('[data-prompt] button').first().click();
          await page.waitForFunction(() => window.writes.length === 1);
          await page.waitForTimeout(300);
          assert.ok(
            (await scrollsSideways(page)) <= 0,
            `wider by ${await scrollsSideways(page)}px`,
          );
          const said = page.locator('[data-prompt] [role="status"]').first();
          assert.ok(await said.isVisible(), 'the refusal is not said');
          assert.equal(
            await page.evaluate(() => getSelection().toString().length > 0),
            true,
            'the prompt is not selected',
          );
        }),
      );
    }

    // 08: the menu opens leftwards from its button, which wrapped to the left edge under long breadcrumbs.
    for (const slug of ['storage/workflows', 'storage/durable-objects']) {
      await check(`ja 320px ${slug}: the page menu opens on the screen`, () =>
        on(`/ja/docs/${slug}`, 320, async (page) => {
          await page.locator('[data-track-placement="page_actions"] button[aria-haspopup]').click();
          const menu = page.getByRole('menu').first();
          await menu.waitFor();
          const box = await menu.boundingBox();
          assert.ok(box.x >= 0 && box.x + box.width <= 320, JSON.stringify(box));
          for (const item of await page.getByRole('menuitem').all()) {
            const at = await item.boundingBox();
            assert.ok(at.x >= 0 && at.x + at.width <= 320, 'an item is off the screen');
          }
        }),
      );
    }

    // 09: a menu closes before the clipboard answers. Check the actual page and the outcome
    // of each attempt, including the writeText fallback after a failed Markdown fetch.
    for (const method of ['write', 'writeText']) {
      await check(`ja 390px: copy page reports failure, retry and refusal with ${method}`, () =>
        on('/ja/docs/get-started/agents', 390, async (page) => {
          if (method === 'writeText') {
            await page.evaluate(() => {
              delete navigator.clipboard.write;
            });
          }
          const actions = page.locator('[data-track-placement="page_actions"]');
          const said = actions.getByRole('status');
          const labels = docsChrome('ja');
          const copy = async (word) => {
            await actions.locator('button[aria-haspopup]').click();
            await page.getByRole('menuitem').first().click();
            await said.filter({ hasText: word }).waitFor({ timeout: 5000 });
            assert.equal(await said.textContent(), word);
            const box = await said.boundingBox();
            assert.ok(box.x >= 0 && box.x + box.width <= 390, 'said off the screen');
          };
          const markdown = '**/get-started/agents.ja.md';
          await page.route(markdown, (route) => route.fulfill({ status: 503 }), { times: 1 });
          await copy(labels.copyFailed);
          assert.equal(await page.evaluate(() => window.writes.length), 0);
          const [response] = await Promise.all([
            page.waitForResponse(markdown, { timeout: 5000 }),
            copy(labels.copied),
          ]);
          const text = await response.text();
          assert.ok(text.length > 0);
          assert.equal(await page.evaluate(() => window.writes[0]), text);
          await page.evaluate(() => {
            window.clipboardDoes = 'refuse';
          });
          await copy(labels.copyFailed);
        }),
      );
    }
    await check('ja 1280px: a late refusal cannot replace a successful page copy', () =>
      on('/ja/docs/get-started/agents', 1280, async (page) => {
        const button = page.locator('[data-track-placement="page_actions"] button').first();
        await page.evaluate(() => {
          window.clipboardDoes = 'wait';
        });
        await button.click();
        await page.waitForFunction(() => typeof window.refuse === 'function');
        await page.evaluate(() => {
          window.clipboardDoes = 'take';
        });
        await button.click();
        const copied = docsChrome('ja').copied;
        await button.getByText(copied, { exact: true }).waitFor({ timeout: 5000 });
        await page.evaluate(() => window.refuse());
        await page.waitForTimeout(250);
        assert.equal(await button.textContent(), copied);
      }),
    );

    // 10: below `lg` the docs header is the field, and its focus ring was the field's own colour.
    for (const width of [390, 820, 1280]) {
      await check(`en ${width}px, light: every control of the docs header shows its focus`, () =>
        on('/en/docs', width, async (page) => {
          const seen = [];
          for (let press = 0; press < 14; press += 1) {
            await page.keyboard.press('Tab');
            const inHeader = await page.evaluate(
              () =>
                document.activeElement?.closest('header[data-track-placement="docs_header"]') !==
                null,
            );
            if (!inHeader) {
              break;
            }
            // Past the transition of the colours, which is where the ring used to vanish.
            await page.waitForTimeout(500);
            seen.push(
              await page.evaluate(() => {
                const element = document.activeElement;
                const style = getComputedStyle(element);
                let behind = getComputedStyle(document.body).backgroundColor;
                // From its parent: the ring is drawn 2px outside the control, on what is around it.
                for (let at = element.parentElement; at !== null; at = at.parentElement) {
                  const colour = getComputedStyle(at).backgroundColor;
                  if (!/rgba\(.*, 0\)$|transparent/u.test(colour)) {
                    behind = colour;
                    break;
                  }
                  // The name's column from `lg` up: its field is drawn beside it, not around it.
                  if (at.classList.contains('on-field')) {
                    const probe = document.createElement('i');
                    probe.style.backgroundColor = 'var(--color-field)';
                    document.body.append(probe);
                    behind = getComputedStyle(probe).backgroundColor;
                    probe.remove();
                    break;
                  }
                }
                return {
                  what: (element.getAttribute('aria-label') ?? element.textContent ?? '')
                    .trim()
                    .slice(0, 24),
                  ring: style.outlineStyle === 'none' ? 'none' : style.outlineColor,
                  behind,
                };
              }),
            );
          }
          assert.ok(seen.length >= 4, `only ${seen.length} controls were reached`);
          for (const control of seen) {
            assert.ok(
              control.ring !== 'none' && control.ring !== control.behind,
              `no ring to see: ${JSON.stringify(control)}`,
            );
          }
        }),
      );
    }

    // 11: long headings, a URL in the text, and both directions of the pager can widen the page.
    for (const [slug, width] of [
      ['reference/auth', 390],
      ['storage/workflows', 390],
      ['resources/release-status', 320],
      ['get-started/quick-start', 320],
      ['deploy/deployments', 320],
    ]) {
      for (const locale of LOCALES) {
        await check(`${locale} ${width}px ${slug}: the page is no wider than the screen`, () =>
          on(`/${locale}/docs/${slug}`, width, async (page) => {
            assert.ok(
              (await scrollsSideways(page)) <= 0,
              `wider by ${await scrollsSideways(page)}px`,
            );
          }),
        );
      }
    }

    // 12: the sidebar is sized in rem and its field was cut in px: at a larger text size it outgrew it.
    for (const size of [16, 24]) {
      for (const locale of LOCALES) {
        await check(`${locale}, text at ${size}px: the sidebar is on its field`, () =>
          on(
            `/${locale}/docs/storage/durable-objects`,
            Math.round((1650 * size) / 24) + (size === 16 ? 180 : 0),
            async (page) => {
              const seen = await page.evaluate(() => {
                const aside = document.querySelector('aside[data-track-placement="sidebar"]');
                const column = aside.previousElementSibling.lastElementChild;
                return {
                  shown: getComputedStyle(aside.parentElement).display !== 'none',
                  aside: Math.round(aside.getBoundingClientRect().right),
                  column: Math.round(column.getBoundingClientRect().right),
                  bottom: Math.round(column.getBoundingClientRect().bottom),
                  window: innerHeight,
                  links: [...aside.querySelectorAll('a, p, h2, h3, span')].filter(
                    (element) =>
                      element.getBoundingClientRect().right > column.getBoundingClientRect().right,
                  ).length,
                };
              });
              assert.ok(seen.shown, 'the sidebar is not shown at this width');
              assert.ok(
                seen.aside <= seen.column && seen.links === 0 && seen.bottom >= seen.window,
                JSON.stringify(seen),
              );
            },
            { css: `html{font-size:${size}px}` },
          ),
        );
      }
    }

    // 16: three columns beside the row's name did not fit 320px in English, and the page clips.
    for (const locale of LOCALES) {
      await check(`${locale} 320px: the comparison fits, with no tool's name on two lines`, () =>
        on(`/${locale}`, 320, async (page) => {
          const seen = await page.evaluate(() => {
            const table = document.querySelector('#proof table');
            const last = table.querySelector('thead th:last-child').getBoundingClientRect();
            const box = table.parentElement;
            return {
              last: Math.round(last.right),
              box: Math.round(box.getBoundingClientRect().right),
              scrolls: box.scrollWidth > box.clientWidth,
              // Japanese may break anywhere on this page: a name in its column stood as "OpenNe/xt".
              broken: [...table.querySelectorAll('thead th:not(:first-child)')]
                .filter((name) => {
                  const text = document.createRange();
                  text.selectNodeContents(name);
                  return text.getClientRects().length > 1;
                })
                .map((name) => name.textContent),
              note: Math.round(
                Math.max(
                  ...[...document.querySelectorAll('#proof li')].map(
                    (item) => item.getBoundingClientRect().right,
                  ),
                ),
              ),
            };
          });
          assert.ok(seen.box <= 320 && seen.note <= 320, JSON.stringify(seen));
          assert.ok(seen.last <= seen.box || seen.scrolls, JSON.stringify(seen));
          assert.deepEqual(seen.broken, [], JSON.stringify(seen));

          // A clipped header can hide the entire theme switch without widening the document.
          const session = await page.context().newCDPSession(page);
          for (const [width, size] of [
            [320, 20],
            [375, 24],
          ]) {
            await page.setViewportSize({ width, height: 900 });
            await session.send('Page.setFontSizes', { fontSizes: { standard: size } });
            await page.evaluate(() => document.fonts.ready);
            const nav = page.locator('header nav');
            await nav.locator('button[aria-pressed]').waitFor();
            for (const control of await nav.locator('a:visible, button:visible').all()) {
              const rect = await control.boundingBox();
              assert.ok(rect.x >= 0 && rect.x + rect.width <= width, JSON.stringify(rect));
            }
          }
        }),
      );
    }

    // 17: a choice made in another tab was applied without the event the sand listens for.
    await check('a scheme chosen in another tab reaches this one, with its event', () =>
      on('/en', 1280, async (page, context) => {
        await page.evaluate((event) => {
          window.heard = 0;
          addEventListener(event, () => {
            window.heard += 1;
          });
        }, THEME_CHANGED);
        const other = await context.newPage();
        await other.goto(`${origin}/en/docs`);
        for (const [choice, expected] of [
          ['dark', 'dark'],
          ['light', 'light'],
          [null, ''],
        ]) {
          const heard = await page.evaluate(() => window.heard);
          await other.evaluate(
            ([key, value]) => {
              if (value === null) {
                localStorage.removeItem(key);
              } else {
                localStorage.setItem(key, value);
              }
            },
            [THEME_STORAGE_KEY, choice],
          );
          await page.waitForFunction((count) => window.heard > count, heard);
          const classes = await page.evaluate(() =>
            ['dark', 'light']
              .filter((name) => document.documentElement.classList.contains(name))
              .join(' '),
          );
          assert.equal(classes, expected);
        }
      }),
    );

    // 18: the community page is one grid of words and faces. The title ran over a face at 1200px, the
    // label lay over the text on a phone, the Japanese buttons took two rows where one was meant, a
    // long name broke before its last letter on a tablet and a verb before its last two, and what was
    // said of somebody stood beside another person's face.
    for (const [width, size] of [
      [320, 16],
      [390, 16],
      [640, 16],
      [768, 16],
      [1200, 16],
      [1920, 16],
      [320, 32],
      [390, 32],
      [1200, 32],
    ]) {
      for (const locale of LOCALES) {
        await check(
          `${locale} ${width}px, text at ${size}px: nothing on the community page lies over a word`,
          () =>
            on(
              `/${locale}/community`,
              width,
              async (page) => {
                const seen = await page.evaluate(() => {
                  const box = (element, around = 0) => {
                    const { left, right, top, bottom } = element.getBoundingClientRect();
                    return {
                      left: left - around,
                      right: right + around,
                      top: top - around,
                      bottom: bottom + around,
                    };
                  };
                  const words = [];
                  const texts = document.createTreeWalker(
                    document.querySelector('main'),
                    NodeFilter.SHOW_TEXT,
                  );
                  while (texts.nextNode()) {
                    const { currentNode: text } = texts;
                    if (text.parentElement.closest('.brand-label') === null) {
                      const range = document.createRange();
                      range.selectNodeContents(text);
                      for (const line of range.getClientRects()) {
                        // A glyph may reach a pixel past its line; its neighbour is further away.
                        if (line.width > 2) {
                          words.push({ text: text.data, box: line });
                        }
                      }
                    }
                  }
                  const things = [
                    // The label's outline stands outside its box.
                    ['the label', box(document.querySelector('main .brand-label'), 3)],
                    ...[...document.querySelectorAll('main li > :first-child:not(a[href^="/"])')]
                      .filter((element) => element.querySelector('img, canvas') !== null)
                      .map((element) => [
                        element.getAttribute('href') ?? 'the empty place',
                        box(element),
                      ]),
                  ];
                  const over = [];
                  for (const { text, box: word } of words) {
                    for (const [name, thing] of things) {
                      if (
                        word.right > thing.left + 1 &&
                        word.left < thing.right - 1 &&
                        word.bottom > thing.top + 1 &&
                        word.top < thing.bottom - 1
                      ) {
                        over.push(`${name} and “${text.slice(0, 30)}”`);
                      }
                    }
                  }
                  // How many letters stand on the last line of a sentence.
                  const tail = ({ lastChild: text }) => {
                    const range = document.createRange();
                    const line = (index) => {
                      range.setStart(text, index);
                      range.setEnd(text, index + 1);
                      return range.getBoundingClientRect().top;
                    };
                    let count = 1;
                    while (
                      count < text.length &&
                      line(text.length - 1 - count) === line(text.length - 1)
                    ) {
                      count += 1;
                    }
                    return count;
                  };
                  const people = [
                    ...document.querySelectorAll('[data-track-placement="community_people"] > li'),
                  ].map(({ children: [face, said] }) => ({
                    name: said.firstElementChild.textContent,
                    lines: said.firstElementChild.firstChild.getClientRects?.().length ?? 1,
                    tail: tail(said.children[1]),
                    face: box(face),
                    said: box(said),
                  }));
                  const near = (a, b) => Math.abs(a - b) <= 1;
                  const apart = people
                    .filter(
                      ({ face, said }) =>
                        said.top < face.top - 1 ||
                        said.bottom > face.bottom + 1 ||
                        !(near(said.left, face.right) || near(said.right, face.left)),
                    )
                    .map(({ name }) => name);
                  // Two faces may meet at a corner, and share no side.
                  const touching = people.flatMap(({ name, face }, index) =>
                    people
                      .slice(index + 1)
                      .filter(({ face: other }) => {
                        const across =
                          Math.min(face.right, other.right) - Math.max(face.left, other.left);
                        const down =
                          Math.min(face.bottom, other.bottom) - Math.max(face.top, other.top);
                        return across >= -1 && down >= -1 && (across > 1 || down > 1);
                      })
                      .map((other) => `${name} and ${other.name}`),
                  );
                  const buttons = [
                    ...document.querySelectorAll('[data-track-placement="community_top"] a'),
                  ].map((button) => button.getBoundingClientRect().top);
                  return {
                    faces: things.length - 1,
                    over,
                    apart,
                    touching,
                    broken: people.filter(({ lines }) => lines > 1).map(({ name }) => name),
                    cut: people.filter(({ tail: letters }) => letters < 3).map(({ name }) => name),
                    outside: words
                      .filter(({ box: word }) => word.left < 0 || word.right > innerWidth)
                      .map(({ text }) => text.slice(0, 30)),
                    rows: new Set(buttons).size,
                  };
                });
                assert.ok(seen.faces > 1, JSON.stringify(seen));
                assert.deepEqual(seen.over, []);
                assert.deepEqual(seen.apart, [], 'words that do not stand beside their own face');
                assert.deepEqual(seen.touching, [], 'faces that share a side');
                assert.deepEqual(seen.outside, []);
                if (size === 16) {
                  assert.deepEqual(seen.broken, [], 'names that take more than one line');
                }
                // An English sentence may end in code and its full stop, which are two texts.
                if (size === 16 && locale === 'ja') {
                  assert.deepEqual(seen.cut, [], 'sentences whose last letters are a line');
                }
                if (width >= 1200) {
                  assert.equal(seen.rows, 1, 'the two buttons stand under each other');
                }
              },
              { css: `html{font-size:${size}px}` },
            ),
        );
      }
    }

    await check(
      'ja 1440px: every person on the community page has a picture, served from here',
      () =>
        on('/ja/community', 1440, async (page) => {
          const pictures = await page.locator('main li img').all();
          assert.ok(pictures.length > 0);
          for (const picture of pictures) {
            await picture.scrollIntoViewIfNeeded();
            const source = await picture.evaluate(async (image) => {
              await image.decode();
              return image.currentSrc;
            });
            assert.equal(new URL(source).origin, origin);
          }
        }),
    );

    await check('a locale cookie still gets a static community picture', async () => {
      const url = new URL(avatarPath(PEOPLE[0].login), origin);
      for (const cookie of ['', 'locale=en', 'locale=ja']) {
        const response = await fetch(url, { headers: cookie ? { cookie } : {} });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('content-type'), 'image/png');
        assert.match(response.headers.get('x-arkor-edge') ?? '', /^static;/u);
        await response.arrayBuffer();
      }
    });

    // 19: a card stands on no page, so a broken one is first seen by whoever a link was sent to. This
    // one was once left out of the build: a Function drew it instead, without the fonts, and said 500.
    for (const locale of LOCALES) {
      await check(`${locale}: a link to the community page unfurls into the people on it`, () =>
        on(`/${locale}/community`, 1280, async (page) => {
          const { bytes, ...card } = await page.evaluate(
            async (places) => {
              const { content } = document.querySelector('meta[property="og:image"]');
              const { pathname } = new URL(content);
              const file = await (await fetch(pathname)).blob();
              const picture = await createImageBitmap(file);
              const context = new OffscreenCanvas(picture.width, picture.height).getContext('2d');
              context.drawImage(picture, 0, 0);
              return {
                bytes: file.size,
                pathname,
                size: [picture.width, picture.height],
                bare: places.filter(({ x, y, side }) => {
                  const { data } = context.getImageData(x, y, side, side);
                  return new Set(new Uint32Array(data.buffer)).size === 1;
                }),
              };
            },
            wallOf(PEOPLE.length + 1, 1200, 630),
          );
          assert.deepEqual(card, {
            pathname: `${locale === 'ja' ? '/ja' : ''}/community/opengraph-image`,
            size: [1200, 630],
            bare: [],
          });
          // WhatsApp asks for less than 600 KB of the picture beside a link.
          assert.ok(bytes < 600_000, `the card weighs ${bytes} bytes`);
        }),
      );
    }

    // 20: the middleware passes over a path with a dot in it, and a Function drew a card for each. The
    // first way to stop that also took the English cards from the build's files, and they said 500.
    await check('a card is a picture in both languages, and in no other', async () => {
      for (const card of ['/opengraph-image', '/community/opengraph-image']) {
        for (const pathname of [card, `/ja${card}`]) {
          const { status, headers } = await fetch(`${origin}${pathname}`);
          assert.deepEqual([status, headers.get('content-type')], [200, 'image/png'], pathname);
        }
        assert.equal((await fetch(`${origin}/x.1${card}`)).status, 404, `/x.1${card}`);
      }
    });
  } finally {
    await browser.close();
  }
}

const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const server = spawn(
  process.execPath,
  [path.join(SITE, 'node_modules/upwind/dist/cli.js'), 'preview', '--port', String(port)],
  {
    cwd: SITE,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', UPWIND_TELEMETRY_DISABLED: '1' },
    stdio: ['ignore', 'ignore', 'inherit'],
  },
);
const stopped = new Promise((resolve) => server.once('exit', resolve));
try {
  const deadline = AbortSignal.timeout(START_MS);
  let last = 'no response';
  for (;;) {
    assert.equal(server.exitCode, null, 'the preview stopped: run `pnpm build` first');
    try {
      const response = await fetch(`${origin}/en`, { signal: deadline });
      await response.body?.cancel();
      if (response.ok) break;
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error.message;
    }
    assert.ok(!deadline.aborted, `GET /en did not become ready in ${START_MS} ms (${last})`);
    await sleep(250);
  }
  await run(origin);
} finally {
  server.kill('SIGTERM');
  await stopped;
}
if (failed > 0) {
  console.log(`\n${failed} failed`);
  process.exitCode = 1;
} else {
  console.log('\nevery page case passed');
}
