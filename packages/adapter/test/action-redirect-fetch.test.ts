import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * What the runtime tells a Server Action's own `fetch` apart by (`runtime/src/action-redirects.ts`),
 * read off the code each supported Next.js publishes: every request the action handler makes is
 * marked `next: { internal: 1 }`, and either names how it takes a redirect or is the `GET` the
 * runtime follows in its place. A release that marks them otherwise without naming one would be left
 * to follow a redirect to another origin.
 */

const require = createRequire(import.meta.url);
const RELEASES = [
  'next',
  'next-16-4-3',
  'next-16-4-4',
  'next-16-4-5',
  'next-16-4-6',
  'next-16-5-0',
  'next-16-5-1',
];
/** The options of one of the handler's requests, up to its mark, minified or not. */
const MARKED = /fetch\([\w$]+,\s*(\{[^{}]*next:\s*\{[^{}]*internal:\s*1\s*\})/gu;
/** One that names how it takes a redirect, or is the one the runtime follows itself. */
const KEPT = /redirect:\s*["']manual["']|method:\s*["']GET["']/u;
/** The request for the page an action redirects to, and the one that forwards an action. */
const REQUESTS = 2;

/** The action handler as it is built for production: in each App Router runtime, and by itself. */
function handlers(release: string): string[] {
  const dist = path.join(path.dirname(require.resolve(`${release}/package.json`)), 'dist');
  const runtimes = path.join(dist, 'compiled/next-server');
  return [
    path.join(dist, 'server/app-render/action-handler.js'),
    path.join(dist, 'esm/server/app-render/action-handler.js'),
    ...readdirSync(runtimes)
      .filter((name) => /^app-page.*\.runtime\.prod\.js$/u.test(name))
      .map((name) => path.join(runtimes, name)),
  ];
}

describe('the requests a Server Action’s handler makes', () => {
  it.each(RELEASES)('are ones the runtime keeps on the application’s origin, in %s', (release) => {
    const files = handlers(release);

    expect(files.length).toBeGreaterThan(2);

    const requests = files.map((file) =>
      [...readFileSync(file, 'utf8').matchAll(MARKED)].map(([, init = '']) => init),
    );

    expect(requests.map((made) => made.length)).toStrictEqual(files.map(() => REQUESTS));
    expect(requests.flat().filter((init) => !KEPT.test(init))).toStrictEqual([]);
  });
});
