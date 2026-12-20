import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { prepareBunExternals } from '../../src/dev/bun-externals.ts';

const file = createRequire(import.meta.url).resolve(
  'next/dist/server/dev/hot-reloader-turbopack.js',
);
const url = pathToFileURL(file).href;
const source = readFileSync(file, 'utf8');

describe('external package lookup under Bun', () => {
  it('prepares the actual dev output directory before Turbopack starts resolving dependencies', () => {
    const result = prepareBunExternals(url, source);
    const mkdir = result.indexOf('join(distDir, "node_modules")');

    expect(mkdir).toBeGreaterThan(0);
    expect(mkdir).toBeGreaterThan(result.indexOf('recursiveDeleteSyncWithAsyncRetries'));
    expect(mkdir).toBeLessThan(result.indexOf('await bindings.turbo.createProject('));
  });

  it('leaves unrelated code alone and rejects ambiguous Next.js implementations', () => {
    expect(prepareBunExternals('file:///example/server/chunks/app.js', source)).toBe(source);
    expect(() => prepareBunExternals(url, '')).toThrow('unsupported Next.js');
    expect(() => prepareBunExternals(url, source + source)).toThrow('unsupported Next.js');
  });
});
