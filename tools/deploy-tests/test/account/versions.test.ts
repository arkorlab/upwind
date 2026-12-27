import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { readRecords } from '../../src/account/records.ts';
import { observedVersions, onlyVersions } from '../../src/account/versions.ts';

describe('installed versions', () => {
  it('filters arbitrary data before retaining a version record', () => {
    expect(
      onlyVersions({ extra: '1.2.3', node: '24.24.0', vinext: 'file:../private', react: 9 }),
    ).toStrictEqual({ node: '24.24.0' });
  });

  it('observes only the installed numeric releases without loading a package', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'deploy-versions-'));
    try {
      const pkg = path.join(root, 'node_modules/next');
      mkdirSync(pkg, { recursive: true });
      writeFileSync(
        path.join(pkg, 'package.json'),
        JSON.stringify({ name: 'next', version: '16.5.3' }),
      );
      const versions = observedVersions(root, 'node');
      const suite = 'test/e2e/some.test.ts';
      const records = path.join(root, 'records');
      mkdirSync(records);
      writeFileSync(
        path.join(records, 'one.json'),
        JSON.stringify({ suite, stage: 'served', versions: { ...versions, extra: '1.2.3' } }),
      );

      expect(versions).toStrictEqual({ node: process.versions.node, next: '16.5.3' });
      expect(readRecords(records, new Set([suite])).observed).toStrictEqual([
        { suite, stage: 'served', versions },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
