import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

/**
 * A server whose runner was killed (`runner.ts`), with real processes: one that stands in for `npx`,
 * and below it one that serves until it is stopped.
 */

const RUNNER = pathToFileURL(path.join(import.meta.dirname, '../src/runner.ts')).href;
/** Long enough for a server that looks for its runner to have found it gone, and more. */
const SETTLED_MS = 1500;

function alive(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

/** The process id of a server, left behind by the runner it was started under. */
async function orphaned(
  command: string,
  { detached = false }: { readonly detached?: boolean } = {},
): Promise<number> {
  const server = `import(${JSON.stringify(RUNNER)}).then(({ stopWithRunner }) => {
    stopWithRunner();
    setInterval(() => {}, 1000);
    console.log(process.pid);
  });`;
  const npx = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(server)}], {
    stdio: 'inherit',
    detached: ${String(detached)},
  });`;
  const runner = spawn(process.execPath, ['-e', npx], {
    env: { ...process.env, npm_command: command },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const [printed] = (await once(runner.stdout, 'data')) as [Buffer];
  runner.kill('SIGKILL');
  await once(runner, 'exit');
  return Number(printed.toString());
}

describe.skipIf(process.platform === 'win32')('`stopWithRunner`', () => {
  it('stops a server once the npx or pnpm exec that ran it is gone', async () => {
    const pid = await orphaned('exec');

    await vi.waitFor(
      () => {
        expect(alive(pid)).toBe(false);
      },
      { timeout: 10_000, interval: 50 },
    );
  });

  it('leaves a server a script put in the background, and one started to outlive its parent', async () => {
    const pids = [await orphaned('run-script'), await orphaned('exec', { detached: true })];
    await new Promise((resolve) => {
      setTimeout(resolve, SETTLED_MS);
    });
    const left = pids.filter((pid) => alive(pid));
    for (const pid of left) {
      process.kill(pid, 'SIGKILL');
    }

    expect(left).toStrictEqual(pids);
  });
});
