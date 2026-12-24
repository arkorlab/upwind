import { describe, expect, it } from 'vitest';

import * as source from '../src/index.ts';
import { refuseOldNode } from '../src/node-gate.ts';

const on = (node: string): NodeJS.ProcessVersions => ({ ...process.versions, node });

describe('a build on a Node.js the adapter does not run on', () => {
  it('is stopped, and told why', async () => {
    await expect(refuseOldNode(on('22.24.0'))).rejects.toThrow(
      /runs on Node\.js 24 and later, and this build runs on 22\.24\.0/u,
    );
  });

  it('is let through on one it runs on', async () => {
    await expect(refuseOldNode(on('24.0.0'))).resolves.toBeUndefined();
  });

  it('is asked first by the published entry, which exports what the sources do', async () => {
    // Built before the unit tests, as `project-config-package.test.ts` says.
    const entry = new URL('../dist/index.js', import.meta.url).href;
    const published = (await import(entry)) as Record<string, unknown>;

    expect(new Set(Object.keys(published))).toStrictEqual(new Set(Object.keys(source)));
  });
});
