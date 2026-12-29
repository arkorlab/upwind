import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { printListening, printReady } from '../../src/dev/banner.ts';
import { createSession } from '../../src/dev/session.ts';
import { localChecks } from '../../src/local-checks.ts';
import { terminal } from '../../src/terminal.ts';

function session() {
  return createSession({
    projectDir: process.cwd(),
    hostname: undefined,
    upwindVersion: undefined,
  });
}

describe('the dev banner', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('distinguishes the running dev server and its status URL from a Workers preview', () => {
    const log = vi.spyOn(console, 'log').mockReturnValue();
    const run = session();
    run.address = 'http://127.0.0.1:3001';
    run.adapterPath = '/app/adapter';
    vi.stubEnv('VERCEL', undefined);
    vi.stubEnv('UPWIND_BUILD_TARGET', undefined);
    vi.stubEnv('npm_config_user_agent', 'pnpm/12.18.0');

    printListening(run);

    expect(log).toHaveBeenCalledWith('  - Status:    http://127.0.0.1:3001/__upwind');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Same Next.js server as `next dev`'));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('local storage in .upwind/'));
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining('--remote-ai'));
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining('preview'));

    run.readyTick = run.startedTick + 100;
    printReady(run, 'cloudflare');

    expect(log).toHaveBeenCalledWith('  ✓ Next.js ready in 100ms');
    expect(log).toHaveBeenCalledWith('    pnpm upwind build && pnpm upwind preview --check');
  });

  it('leads with the URL and keeps the introduction out of config restarts', () => {
    const log = vi.spyOn(console, 'log').mockReturnValue();
    const screen = terminal({ isTTY: true, columns: 40 }, { NO_COLOR: '1' });
    vi.stubEnv('VERCEL', undefined);
    vi.stubEnv('UPWIND_BUILD_TARGET', undefined);
    vi.stubEnv('npm_config_user_agent', 'pnpm/12.18.0');
    const run = session();
    run.address = 'http://127.0.0.1:3001';
    run.adapterPath = '/app/adapter';
    printListening(run, false, false, screen);
    printReady(run, 'cloudflare', false, screen);
    const first = log.mock.calls.flat().join('\n');

    expect(first).toContain('🐬 upwind dev');
    expect(first.indexOf(run.address)).toBeLessThan(first.indexOf('next dev'));
    expect(first).toContain('pnpm upwind build\n    pnpm upwind preview --check');
    expect(first).not.toContain('\u{1B}');
    expect(first.split('\n').every((line) => line.length <= 40)).toBe(true);

    log.mockClear();
    printListening(run, false, true, screen);
    printReady(run, 'cloudflare', true, screen);
    const again = log.mock.calls.flat().join('\n');

    expect(again).toBe(`  Local   ${run.address}\n  ✓ Next.js ready`);
  });

  it('calls out requests that can use a real Cloudflare account', () => {
    const log = vi.spyOn(console, 'log').mockReturnValue();
    printListening(session(), true);

    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('Workers AI requests use your Cloudflare account'),
    );
  });

  it('does not suggest a build that needs a missing adapter', () => {
    const log = vi.spyOn(console, 'log').mockReturnValue();
    printReady(session(), 'cloudflare');

    expect(log).not.toHaveBeenCalledWith(expect.stringContaining('upwind build'));
  });

  it.each(['node', undefined] as const)(
    'leaves Workers advice out for a %s adapter target',
    (target) => {
      const log = vi.spyOn(console, 'log').mockReturnValue();
      printReady({ ...session(), adapterPath: '/app/adapter' }, target);

      expect(log).not.toHaveBeenCalledWith(expect.stringContaining('upwind preview'));
    },
  );

  it('offers to open a previous Workers build without claiming it includes recent edits', () => {
    const projectDir = mkdtempSync(path.join(tmpdir(), 'upwind-banner-'));
    try {
      const log = vi.spyOn(console, 'log').mockReturnValue();
      vi.stubEnv('VERCEL', undefined);
      vi.stubEnv('UPWIND_BUILD_TARGET', undefined);
      vi.stubEnv('npm_config_user_agent', 'bun/1.4.4');
      mkdirSync(path.join(projectDir, '.arkor'));
      writeFileSync(path.join(projectDir, '.arkor/bundle.json'), '{}');
      printReady({ ...session(), projectDir, adapterPath: '/app/adapter' }, 'cloudflare');

      expect(log).toHaveBeenCalledWith(`    ${localChecks(projectDir).preview}`);
      expect(log).not.toHaveBeenCalledWith(expect.stringContaining('--check'));
    } finally {
      rmSync(projectDir, { recursive: true, force: true });
    }
  });

  it.each([
    ['UPWIND_BUILD_TARGET', 'node'],
    ['VERCEL', '1'],
  ])('does not offer a Workers preview for %s=%s', (key, value) => {
    const log = vi.spyOn(console, 'log').mockReturnValue();
    const run = session();
    run.adapterPath = '/app/adapter';
    vi.stubEnv('NEXT_ADAPTER_PATH', undefined);
    vi.stubEnv(key, value);
    printReady(run, 'cloudflare');

    expect(log).not.toHaveBeenCalledWith(expect.stringContaining('upwind preview'));
  });

  it.each([
    ['npm/11.0.0', 'npx'],
    ['bun/1.4.4', 'bunx'],
    ['yarn/4.0.0', 'yarn'],
    ['pnpm/12.18.0', 'pnpm'],
    [undefined, 'npx'],
  ])('keeps the app directory for the runner %s', (agent, runner) => {
    vi.stubEnv('npm_config_user_agent', agent);
    const app = process.platform === 'win32' ? '"my app"' : "'my app'";

    expect(localChecks(path.resolve('my app'))).toStrictEqual({
      build: `${runner} upwind build ${app}`,
      check: `${runner} upwind preview ${app} --check`,
      preview: `${runner} upwind preview ${app}`,
    });
  });
});
