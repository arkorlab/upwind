import { rmSync } from 'node:fs';

import { assert, describe, expect, it, onTestFinished } from 'vitest';

import { readPlan } from '../../src/migrate/plan.ts';
import { readProject } from '../../src/migrate/project.ts';
import { type Fixture, written } from './fixtures.ts';

const ROOT = JSON.stringify({ kv_namespaces: [{ binding: 'VISITS', id: 'private-id' }] });
const SITE = '[[kv_namespaces]]\nbinding = "SESSIONS"\nid = "site-id"\n';

async function planFor(files: Fixture) {
  const dir = written({
    'package.json': JSON.stringify({
      name: 'shop',
      dependencies: { next: '16.5.3' },
      scripts: { build: 'next build ./site/' },
    }),
    'site/app/page.tsx': '',
    ...files,
  });
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return readPlan(dir, await readProject(dir), { command: 'migrate', version: 'latest' });
}

describe('migrating Wrangler bindings when Next.js builds a subdirectory', () => {
  it('reads the package configuration and adds its bindings to the site', async () => {
    const { blockers, wrangler, left } = await planFor({ 'wrangler.json': ROOT });

    expect(blockers).toStrictEqual([]);
    expect(wrangler?.file).toBe('wrangler.json');
    expect(left.join('\n')).toContain('add to site/upwind.config.ts');
    expect(left.join('\n')).toContain(
      'VISITS: {"type":"kv","id":"<the id at kv_namespaces[0].id in wrangler.json>"}',
    );
    expect(JSON.stringify({ wrangler, left })).not.toContain('private-id');
  });

  it('prefers any supported site file to a higher-priority extension at the package root', async () => {
    const { wrangler, left } = await planFor({
      'wrangler.json': ROOT,
      'site/wrangler.toml': SITE,
    });

    expect(wrangler?.file).toBe('site/wrangler.toml');
    expect(left.join('\n')).toContain(
      'SESSIONS: {"type":"kv","id":"<the id at kv_namespaces[0].id in site/wrangler.toml>"}',
    );
    expect(left.join('\n')).not.toContain('VISITS');
  });

  it.each(['site/upwind.json', 'site/upwind.jsonc'])(
    'keeps the bindings in %s without shadowing it with a TypeScript file',
    async (file) => {
      const { left } = await planFor({ 'wrangler.json': ROOT, [file]: '{}' });
      const step = left.find((line) => line.includes(`add to ${file},`));

      assert.isDefined(step);
      const json = step.slice(step.indexOf('{'));

      expect(JSON.parse(json)).toMatchObject({
        deploy: { bindings: { VISITS: { type: 'kv' } } },
      });
    },
  );

  it('plans without bindings if neither directory has a configuration', async () => {
    const { blockers, wrangler, left } = await planFor({});

    expect(blockers).toStrictEqual([]);
    expect(wrangler).toBeUndefined();
    expect(left.join('\n')).not.toContain('bindings');
  });

  it.each([
    [{ 'wrangler.json': ROOT, 'site/wrangler.jsonc': '{' }, 'site/wrangler.jsonc'],
    [{ 'wrangler.json': ROOT, 'site/wrangler.jsonc/data': '' }, 'site/wrangler.jsonc'],
    [{ 'wrangler.json': '{' }, 'wrangler.json'],
  ] as const)(
    'stops at an invalid or unreadable %s instead of silently skipping it',
    async (files, file) => {
      const { blockers, wrangler, plan } = await planFor(files);

      expect(blockers).toMatchObject([{ code: 'wrangler-unreadable' }]);
      expect(blockers[0]?.message).toContain(file);
      expect(wrangler).toBeUndefined();
      expect(plan.edits).toStrictEqual([]);
    },
  );
});
