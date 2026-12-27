/* eslint-disable vitest/require-hook -- a program the PTY suite runs in a terminal of its own, not a suite. */
import { offerStar } from '../../src/star.ts';

/**
 * A deploy's ending, as far as the star question is concerned: a new deployment live, exit code 0,
 * and the question asked of this process's own terminals — which the test gives it as a PTY. What
 * the test varies comes in `STAR_DRIVER`; everything else is the process's own.
 */

const config = JSON.parse(process.env['STAR_DRIVER'] ?? '{}') as {
  readonly configDir: string;
  readonly projectDir: string;
  readonly answerMs?: number;
  readonly ghMs?: number;
};

process.exitCode = 0;
await offerStar({
  run: {
    outcome: 'live',
    exitCode: 0,
    json: false,
    dryRun: false,
    buildOnly: false,
    warned: false,
  },
  env: process.env,
  terminals: {
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    input: process.stdin,
    output: process.stdout,
  },
  configDir: config.configDir,
  projectDir: config.projectDir,
  answerMs: config.answerMs,
  ghMs: config.ghMs,
});
process.stdout.write('DRIVER-DONE\n');
