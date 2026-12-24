import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const PACKAGES = path.resolve(import.meta.dirname, '../../..');
const DATE = /(?:compatibilityDate: |COMPATIBILITY_DATE = )'(\d{4}-\d{2}-\d{2})'/gu;
/** What a deploy uploads the edge, the cache and the project's other Workers at. */
const WORKERS = 'upwind/src/deploy/uploads.ts';
/** What a build has its Functions uploaded at. */
const FUNCTIONS = 'adapter/src/function.ts';

/** The compatibility dates a file of the packages writes out. */
function datesIn(file: string): Set<string> {
  const text = readFileSync(path.join(PACKAGES, file), 'utf8');
  return new Set([...text.matchAll(DATE)].map(([, date = '']) => date));
}

/**
 * Each place writes the date out for itself, since none of them imports from the others, and one left
 * behind runs the code on a runtime that behaves as no deployment's does.
 */
describe('the compatibility date', () => {
  it.each([
    ['cache/vitest.config.mts', WORKERS],
    ['edge/vitest.config.mts', WORKERS],
    ['local/src/stack.ts', WORKERS],
    ['runtime/vitest.workers.config.mts', FUNCTIONS],
    ['sdk/vitest.workers.config.mts', FUNCTIONS],
    ['upwind/src/resources/local-runtime-options.ts', FUNCTIONS],
  ])('is in %s the one of %s', (file, deployed) => {
    expect(datesIn(deployed).size).toBe(1);
    expect(datesIn(file)).toStrictEqual(datesIn(deployed));
  });
});
