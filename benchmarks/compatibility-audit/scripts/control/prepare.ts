import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Readies a copy of the Next.js checkout, built as the deploy tests build it, for a control run: the
 * probe beside every case, and waits cut short. What `empty-server.ts` answers never changes, so a wait
 * for it to come to something ends the same after one second as after ten, and a run of the suites
 * takes an hour less for each. No test is edited. On a copy, since the checkout is what the real runs use.
 */
const [nextDir] = process.argv.slice(2);
if (nextDir === undefined) {
  throw new Error('usage: node prepare.ts <a copy of the Next.js checkout>');
}
const PROBE = path.join(import.meta.dirname, 'probe.cjs');

const EDITS: readonly (readonly [string, string, string])[] = [
  [
    'jest.config.js',
    `setupFilesAfterEnv: ['<rootDir>/jest-setup-after-env.ts'],`,
    `setupFilesAfterEnv: ['<rootDir>/jest-setup-after-env.ts', ${JSON.stringify(PROBE)}],`,
  ],
  [
    'test/lib/next-test-utils.ts',
    'for (let tries = 0; tries < 30; tries++) {',
    'for (let tries = 0; tries < 2; tries++) {',
  ],
  [
    'test/lib/next-test-utils.ts',
    '  const started = performance.now()\n\n  while (true) {',
    '  const started = performance.now()\n  duration = Math.min(duration, 1000)\n\n  while (true) {',
  ],
  ['test/lib/browsers/playwright.ts', 'timeout = 10_000,', 'timeout = 1_000,'],
  ['test/lib/browsers/playwright.ts', 'timeout: 5_000,', 'timeout: 1_000,'],
  [
    'test/lib/browsers/playwright.ts',
    'const defaultTimeout = process.env.NEXT_E2E_TEST_TIMEOUT',
    'const defaultTimeout = process.env.AUDIT_CONTROL ? 2_000 : process.env.NEXT_E2E_TEST_TIMEOUT',
  ],
  // The browser Playwright would download, where the machine has one of its own to name.
  [
    'run-tests.js',
    '      ...launchOptions,\n',
    '      ...launchOptions,\n      executablePath: process.env.AUDIT_CONTROL_BROWSER,\n',
  ],
  [
    'test/lib/browsers/playwright.ts',
    'return await browserType.launch(launchOptions)',
    'return await browserType.launch({ ...launchOptions, executablePath: process.env.AUDIT_CONTROL_BROWSER })',
  ],
];

for (const [file, from, to] of EDITS) {
  const at = path.join(nextDir, file);
  const source = readFileSync(at, 'utf8');
  if (source.includes(to)) {
    continue;
  }
  // Another release may have moved it: said here, rather than run without it.
  if (source.split(from).length !== 2) {
    throw new Error(`${file} does not hold this once: ${from}`);
  }
  writeFileSync(
    at,
    source.replace(from, () => to),
  );
}
