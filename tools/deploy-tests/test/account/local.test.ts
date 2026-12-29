import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { configurePreview, previewCommand } from '../../src/account/local.ts';
import { withoutInspector } from '../../src/account/vinext.ts';
import { addressIn } from '../../src/local-server.ts';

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
    configurePreview('opennext', appDir, ENV, 4001);
    const config: unknown = JSON.parse(readFileSync(path.join(appDir, 'wrangler.jsonc'), 'utf8'));

    expect(config).toMatchObject({
      vars: { PORT: '4001', FEATURE: 'on' },
      images: { binding: 'IMAGES' },
    });
  });

  it('has its variables beside the bindings vinext built it with', () => {
    const appDir = application();
    const output = path.join(appDir, '.cloudflare/output/v1/workers/default');
    mkdirSync(output, { recursive: true });
    const file = path.join(output, 'worker.config.json');
    writeFileSync(file, JSON.stringify({ name: 'app', env: { IMAGES: { type: 'images' } } }));
    const vite = path.join(appDir, 'vite.config.ts');
    writeFileSync(vite, 'export default { plugins: [vinext(), cloudflare({ a: 1 })] };\n');
    configurePreview('vinext', appDir, ENV, 4000);
    // Again, on another port, where another process took the first.
    configurePreview('vinext', appDir, ENV, 4001);

    expect(readFileSync(vite, 'utf8')).toMatch(/cloudflare\(\{\s*inspectorPort: false,\s*a: 1/u);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
      env: {
        PORT: { type: 'text', value: '4001' },
        FEATURE: { type: 'text', value: 'on' },
        IMAGES: { type: 'images' },
      },
    });
  });

  it('keeps a PORT the application or its suite sets', () => {
    const appDir = application();
    configurePreview('opennext', appDir, [{ name: 'PORT', value: '1', secret: false }], 4001);
    const config: unknown = JSON.parse(readFileSync(path.join(appDir, 'wrangler.jsonc'), 'utf8'));

    expect(config).toMatchObject({ vars: { PORT: '1' } });
  });

  it('has no inspector where the plugin was given no options, as for the Pages Router', () => {
    expect(withoutInspector('plugins: [vinext(), cloudflare()]')).toBe(
      'plugins: [vinext(), cloudflare({ inspectorPort: false })]',
    );
  });

  it('has no preview of a Vite configuration whose plugin it cannot tell of the inspector', () => {
    expect(() => withoutInspector('export default {};')).toThrow('no Cloudflare plugin');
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

  /** As wrangler 4.177.0 and Vite 8.4.5 print it, colours and all. */
  it.each([
    ['opennext', '⎔ Starting local server...\n[wrangler:info] Ready on http://127.0.0.1:4001\n'],
    [
      'vinext',
      '  \u{1B}[32m➜\u{1B}[39m  \u{1B}[1mLocal\u{1B}[22m:   \u{1B}[36mhttp://127.0.0.1:\u{1B}[1m4001\u{1B}[22m/\u{1B}[39m\n',
    ],
  ] as const)('serves where %s itself says it does, and nowhere before', (target, said) => {
    const { ready } = previewCommand(target, '/app', PORTS);

    expect(new URL(addressIn(said, ready) ?? '').origin).toBe('http://127.0.0.1:4001');
    expect(addressIn('Starting local server...\n', ready)).toBeUndefined();
  });
});
