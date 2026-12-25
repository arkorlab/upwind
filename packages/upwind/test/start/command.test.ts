import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { runStart } from '../../src/start/command.ts';

/** Says that it is up, ends with 3 where a Ctrl+C is passed on to it, and with 0 once it is told to. */
const SERVER = `
  import { existsSync, writeFileSync } from 'node:fs';
  process.on('SIGINT', () => process.exit(3));
  writeFileSync('up', '');
  setInterval(() => {
    if (existsSync('end')) setTimeout(() => process.exit(0), 100);
  }, 10);
`;

function builtProject(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'upwind-start-'));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const native = path.join(dir, '.arkor/node');
  mkdirSync(native, { recursive: true });
  writeFileSync(
    path.join(native, 'manifest.json'),
    JSON.stringify({ format: 'upwind-node', v: 1 }),
  );
  writeFileSync(path.join(native, 'server.mjs'), SERVER);
  return dir;
}

function onPlatform(platform: NodeJS.Platform): void {
  const { platform: own } = process;
  Object.defineProperty(process, 'platform', { value: platform });
  onTestFinished(() => {
    Object.defineProperty(process, 'platform', { value: own });
  });
}

describe('a Ctrl+C on `upwind start`', () => {
  it.each([
    ['is passed on to the server', 'linux', 3],
    ['is left to the console on Windows, where `kill` ends the server at once', 'win32', 0],
  ] as const)('%s', async (_what, platform, code) => {
    const projectDir = builtProject();

    const ended = runStart({ projectDir, envFiles: [] });
    await vi.waitFor(() => {
      expect(existsSync(path.join(projectDir, 'up'))).toBe(true);
    });
    onPlatform(platform);
    process.emit('SIGINT', 'SIGINT');
    writeFileSync(path.join(projectDir, 'end'), '');

    await expect(ended).resolves.toBe(code);
  });
});
