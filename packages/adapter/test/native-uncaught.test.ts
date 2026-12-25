import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

/**
 * What the native server does with what fails outside of any request. A process of its own each
 * time: whether it is still running is what is asked, and Vitest listens for both events in its own.
 */

const run = promisify(execFile);
const LISTEN = new URL('../src/native/uncaught.ts', import.meta.url).href;
/** Next.js's own listeners, which come with the first route module it loads. */
const NEXT = createRequire(import.meta.url).resolve(
  'next/dist/server/node-environment-extensions/process-error-handlers.js',
);
/** An exception out of a timer, a rejection nothing handles, and a word if any of it was outlived. */
const FAIL = [
  "setTimeout(() => { throw new Error('thrown later'); }, 0);",
  "setTimeout(() => { void Promise.reject(new Error('left alone')); }, 10);",
  "setTimeout(() => { process.stdout.write('still running'); }, 50);",
];

async function outcome(lines: readonly string[]): Promise<{ out: string; logged: string[] }> {
  const { stdout, stderr } = await run(
    process.execPath,
    ['--input-type=module', '--eval', [...lines, ...FAIL].join('\n')],
    { cwd: import.meta.dirname },
  );
  // The first line of each error logged, without its stack.
  return { out: stdout, logged: stderr.split('\n').filter((line) => /later|alone/u.test(line)) };
}

describe('what fails outside of any request of the native server', () => {
  const listening = [
    `const { logUncaughtErrors } = await import(${JSON.stringify(LISTEN)});`,
    'logUncaughtErrors();',
  ];

  it('is logged, and the server goes on', async () => {
    await expect(outcome(listening)).resolves.toStrictEqual({
      out: 'still running',
      logged: [
        'upwind: uncaught exception Error: thrown later',
        'upwind: unhandled rejection Error: left alone',
      ],
    });
  });

  it('is logged once where it is a rejection, though Next.js listens as well', async () => {
    const next = [
      "const { createRequire } = await import('node:module');",
      `createRequire(import.meta.url)(${JSON.stringify(NEXT)}).installProcessErrorHandlers(false);`,
    ];
    const { out, logged } = await outcome([...listening, ...next]);

    expect(out).toBe('still running');
    expect(logged.filter((line) => line.includes('left alone'))).toStrictEqual([
      'upwind: unhandled rejection Error: left alone',
    ]);
  });

  it('ends a process that listens for neither', async () => {
    await expect(outcome([])).rejects.toMatchObject({ code: 1, stdout: '' });
  });
});
