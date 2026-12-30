import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { writeManifest } from '../src/manifest.ts';
import { copyTemplate } from '../src/template.ts';
import { ownVersion } from '../src/version.ts';

describe('the scaffolded manifest', () => {
  it('registers Phinbel as a build plugin and a development dependency', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'upwind-scaffold-plugins-'));
    try {
      await copyTemplate(dir);
      await writeManifest(dir, 'shop');
      const manifest: unknown = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));

      expect(manifest).toHaveProperty('devDependencies.phinbel', expect.any(String));
      expect(manifest).not.toHaveProperty('dependencies.phinbel');

      const plugin = path.join(dir, 'node_modules/phinbel');
      await mkdir(plugin, { recursive: true });
      await writeFile(path.join(plugin, 'package.json'), '{"exports":{"./upwind":"./upwind.mjs"}}');
      await writeFile(
        path.join(plugin, 'upwind.mjs'),
        'export const phinbel = () => ({ name: "phinbel" });',
      );
      const load = createRequire(path.join(dir, 'package.json'));

      expect(load('./upwind.config.ts')).toMatchObject({
        default: { plugins: [{ name: 'phinbel' }] },
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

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
