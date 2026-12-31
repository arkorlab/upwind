import path from 'node:path';

import { type Answer, parseCommandArgs } from '../command-args.ts';
import { MAX_PORT } from '../dev/listen.ts';

/**
 * What `upwind preview` understands: a directory whose build to serve, the port to serve it on,
 * each `--env-file` whose variables join the secrets its Functions are given, `--crons`, which fires
 * the build's cron jobs on their schedules while it serves, and `--check`, which asks the build once
 * and ends rather than serving it.
 *
 * Strict, like the other commands' parsers: a flag this does not implement is an error rather than
 * a preview that ignored it.
 */

export interface PreviewOptions {
  readonly projectDir: string;
  /** Where the site is served: `0` for a port the system hands out. */
  readonly port: number;
  /** Files of secrets, in the order given; a later one wins. */
  readonly envFiles: readonly string[];
  /** Ask the build once and end, rather than serve it. */
  readonly check: boolean;
  /** Fire the build's cron jobs on their schedules while it serves. */
  readonly crons: boolean;
  /** With `check`: print one JSON result on stdout, and everything else on stderr (`output.ts`). */
  readonly json?: boolean | undefined;
}

export type PreviewRequest =
  | { readonly answer: Answer }
  | { readonly answer: undefined; readonly options: PreviewOptions };

/** Where a preview serves when nothing names a port, as `upwind dev` and `next start` do. */
const DEFAULT_PORT = 3000;
const PORT_SPELLING = /^\d+$/u;

/**
 * The port asked for: `--port`, then `PORT`, then 3000 — but a check, which nothing outside asks,
 * takes any free one unless `--port` names one. An empty value names none, as `upwind dev` reads
 * one: `PORT=${PORT}` with nothing to fill it in is not a port asked for.
 */
function portOf(value: string | undefined, check: boolean): number {
  const asked = value ?? (check ? undefined : process.env['PORT']);
  if (asked === undefined || asked === '') {
    return check ? 0 : DEFAULT_PORT;
  }
  // `Number` would take `1e3`, `0x10` and a string of spaces: a port is written the way it is read.
  const port = PORT_SPELLING.test(asked) ? Number(asked) : NaN;
  if (!Number.isSafeInteger(port) || port > MAX_PORT) {
    const source = value === undefined ? 'PORT' : '--port';
    throw new Error(
      `Use a whole number from 0 to ${MAX_PORT} for ${source}. Set it to 0 to pick a free port.`,
    );
  }
  return port;
}

export function parsePreviewRequest(args: readonly string[]): PreviewRequest {
  const given = parseCommandArgs('preview', args);
  const { answer, positionals } = given;
  if (answer !== undefined) {
    return { answer };
  }
  if (positionals.length > 1) {
    throw new Error(
      `\`upwind preview\` takes at most one directory, and was given ${positionals.length}`,
    );
  }
  const check = given.flag('check');
  const crons = given.flag('crons');
  if (check && crons) {
    throw new Error(
      '--check exits after testing your build. Run `upwind preview --crons` separately to keep cron jobs running.',
    );
  }
  const json = given.flag('json');
  if (json && !check) {
    throw new Error('Use `upwind preview --check --json` to print the check results as JSON.');
  }
  return {
    answer: undefined,
    options: {
      projectDir: path.resolve(positionals[0] ?? '.'),
      port: portOf(given.value('port'), check),
      envFiles: given.values('env-file').map((file) => path.resolve(file)),
      check,
      crons,
      json,
    },
  };
}
