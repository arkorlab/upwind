import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { writeManifest } from '../src/manifest.ts';
import { ownVersion } from '../src/version.ts';

describe('the scaffolded manifest', () => {
  it('pins the CLI and adapter to the same release as the generator', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'upwind-scaffold-version-'));
    try {
      await writeManifest(dir, 'shop');
      const version = await ownVersion();
      const manifest = await readFile(path.join(dir, 'package.json'), 'utf8');

      expect(version).toBeDefined();
      expect(JSON.parse(manifest)).toMatchObject({
        devDependencies: { upwind: version, '@stayingupwind/adapter': version },
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
