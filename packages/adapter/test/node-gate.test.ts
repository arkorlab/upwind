import { spawnSync } from 'node:child_process';

import { describe, expect, it } from 'vitest';

import * as source from '../src/index.ts';
import { refuseOldNode } from '../src/node-gate.ts';

// Built before the unit tests, as `project-config-package.test.ts` says.
const PUBLISHED = new URL('../dist/index.js', import.meta.url);
const PUBLISHED_CONFIG = new URL('../dist/project-config.js', import.meta.url);

const on = (node: string): NodeJS.ProcessVersions => ({ ...process.versions, node });

describe('a build on a Node.js the adapter does not run on', () => {
  it('is stopped, and told why', () => {
    expect(() => {
      refuseOldNode(on('22.24.0'));
    }).toThrow(/runs on Node\.js 24 and later, and this build runs on 22\.24\.0/u);
  });

  it('is let through on one it runs on', () => {
    expect(() => {
      refuseOldNode(on('24.0.0'));
    }).not.toThrow();
  });

  it('is asked first by the published entry, which exports what the sources do', async () => {
    const published = (await import(PUBLISHED.href)) as Record<string, unknown>;

    expect(new Set(Object.keys(published))).toStrictEqual(new Set(Object.keys(source)));
  });

  // In a Node.js of its own: Vitest loads modules its own way, which is not what a config file gets.
  it.each([
    ['a CommonJS config', 'commonjs', `require(url.fileURLToPath(${JSON.stringify(PUBLISHED)}))`],
    ['an ES module config', 'module', `(await import(${JSON.stringify(PUBLISHED)}))`],
    [
      'a config that loads ./project-config beside it, which shares its chunks',
      'module',
      `(await Promise.all([import(${JSON.stringify(PUBLISHED)}), import(${JSON.stringify(PUBLISHED_CONFIG)})]))[0]`,
    ],
  ])('is loaded by %s', (_name, type, load) => {
    const code = `console.log(typeof ${load}.createAdapter)`;

    const run = spawnSync(process.execPath, [`--input-type=${type}`, '--eval', code], {
      encoding: 'utf8',
    });

    expect(run.stderr).toBe('');
    expect(run.stdout.trim()).toBe('function');
  });
});
