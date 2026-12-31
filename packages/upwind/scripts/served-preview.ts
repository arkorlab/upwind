import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

import { cliOf } from './check-deploy-build.ts';

/** `upwind preview` of a project that installed it, served, asked and stopped. */

/** How long a preview may take to start serving; its stack bundles nothing, but workerd starts. */
export const START_MS = 120_000;
/** How long a stopped preview may take to end. */
const STOP_MS = 30_000;
/** What a preview says once it serves, with where. */
const SERVING = /^upwind: serving \S+ at (\S+)/mu;

/** Serve the build, ask it, and stop it with SIGINT: it ends, and its port is let go. */
export async function withPreview(dir: string, ask: (site: URL) => Promise<void>): Promise<void> {
  // The CLI itself, not a launcher before it, so that the signal reaches the process that serves.
  const child = spawn(process.execPath, [cliOf(dir), 'preview', dir, '-p', '0'], {
    cwd: dir,
    env: process.env,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(child, 'exit') as Promise<[number | null, NodeJS.Signals | null]>;
  try {
    const site = await servedAt(child.stdout, exited);
    console.log(`check-preview: serving at ${site.href}`);
    await ask(site);
    child.kill('SIGINT');
    const [code, signal] = await within(exited, STOP_MS, 'the preview did not end on SIGINT');
    assert.equal(signal, null, `the preview ended on ${String(signal)}, not on its own`);
    assert.equal(code, 0, `the preview exited ${String(code)} on SIGINT`);
    await assert.rejects(fetch(site), 'the preview still answers once it ended');
    console.log('check-preview: stopped on SIGINT, and its port with it');
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
    }
  }
}

/** Where the preview says it serves, read from what it prints; it may not end first. */
async function servedAt(stdout: NodeJS.ReadableStream, exited: Promise<unknown>): Promise<URL> {
  const output = { printed: '' };
  const found = new Promise<URL>((resolve) => {
    stdout.on('data', (chunk: Buffer) => {
      process.stdout.write(chunk);
      output.printed += chunk.toString('utf8');
      const match = SERVING.exec(output.printed);
      if (match?.[1] !== undefined) {
        resolve(new URL(match[1]));
      }
    });
  });
  return within(
    Promise.race([found, endedFirst(exited, output)]),
    START_MS,
    'the preview did not serve in time',
  );
}

/** A preview that ended, which it should not have before it served. */
async function endedFirst(
  exited: Promise<unknown>,
  output: { readonly printed: string },
): Promise<never> {
  await exited;
  throw new Error(`the preview ended before it served:\n${output.printed}`);
}

async function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  const { promise: late, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    reject(new Error(what));
  }, ms);
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}
