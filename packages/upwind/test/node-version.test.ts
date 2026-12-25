import { minimumNode } from '@stayingupwind/core/node-version';
import { describe, expect, it } from 'vitest';

import manifest from '../package.json' with { type: 'json' };
import { MIN_NODE } from '../src/migrate/versions.ts';
import { unsupportedNode } from '../src/node-version.ts';

/** The versions a process on this Node.js says, `process.versions` as upwind reads it. */
const on = (node: string, more: Readonly<Record<string, string>> = {}): NodeJS.ProcessVersions => {
  return {
    ...process.versions,
    node,
    ...more,
  };
};

describe('a Node.js upwind does not run on', () => {
  it.each(['22.24.0', '24.0.0', '24.9.9', '18.20.8'])('refuses %s, and says why', async (node) => {
    const refused = await unsupportedNode('0.7.0', on(node));

    expect(refused?.message).toContain(`and this is ${node}`);
    expect(refused?.message).toContain('Nothing was read or changed');
    expect(refused?.next).toBe(
      'npx --yes -p "node@^24.10" -p upwind@0.7.0 upwind <the command and arguments you gave>',
    );
  });

  it.each(['24.10.0', '24.24.0', '26.0.0'])('lets %s run', async (node) => {
    await expect(unsupportedNode('0.7.0', on(node))).resolves.toBeUndefined();
  });

  it('asks nothing of Bun, which names a Node.js it is not', async () => {
    const versions = on('22.6.0', { bun: '1.4.0' });

    await expect(unsupportedNode('0.7.0', versions)).resolves.toBeUndefined();
  });

  it("reads this package's own engines, which migrate's minimum agrees with", () => {
    expect(minimumNode(manifest.engines.node)).toBe(MIN_NODE.join('.'));
    expect(minimumNode('^24.10 || >=26')).toBeUndefined();
  });
});
