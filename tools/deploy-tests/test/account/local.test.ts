import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { configurePreview, previewCommand } from '../../src/account/local.ts';

const ENV = [{ name: 'FEATURE', value: 'on', secret: false }] as const;
const PORTS = { server: 4001, inspector: 4002 };

describe('an application another adapter previews on this machine', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function application(): string {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'upwind-preview-'));
    dirs.push(dir);
    return dir;
  }

  it('has its variables and its images from OpenNext’s configuration', () => {
    const appDir = application();
    configurePreview('opennext', appDir, ENV);
    const config: unknown = JSON.parse(readFileSync(path.join(appDir, 'wrangler.jsonc'), 'utf8'));

    expect(config).toMatchObject({ vars: { FEATURE: 'on' }, images: { binding: 'IMAGES' } });
  });

  it('has its variables beside the bindings vinext built it with', () => {
    const appDir = application();
    const output = path.join(appDir, '.cloudflare/output/v1/workers/default');
    mkdirSync(output, { recursive: true });
    const file = path.join(output, 'worker.config.json');
    writeFileSync(file, JSON.stringify({ name: 'app', env: { IMAGES: { type: 'images' } } }));
    configurePreview('vinext', appDir, ENV);

    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
      env: { FEATURE: { type: 'text', value: 'on' }, IMAGES: { type: 'images' } },
    });
  });

  it.each(['opennext', 'vinext'] as const)('is served by %s on loopback, at its port', (target) => {
    const { file, args } = previewCommand(target, '/app', PORTS);

    expect(path.dirname(file)).toBe(path.join('/app', 'node_modules', '.bin'));
    expect(args.slice(0, 5)).toStrictEqual([
      'preview',
      target === 'opennext' ? '--ip' : '--host',
      '127.0.0.1',
      '--port',
      '4001',
    ]);
  });
});
