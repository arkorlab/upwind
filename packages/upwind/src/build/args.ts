import path from 'node:path';

import { type Answer, parseCommandArgs } from '../command-args.ts';

/**
 * What `upwind build` understands: a directory and the runtime target.
 *
 * `next build`'s own flags — `--debug`, `--profile`, `--no-lint` — are not forwarded. They are not
 * quietly accepted either: `parseArgs` in strict mode refuses what this does not implement, so a flag
 * that would have changed a build is an error rather than a build that ignored it. A project that
 * needs one runs `next build` itself; the `next.config` a scaffolded project has names the adapter,
 * so that build produces the same bundle this one does.
 *
 * The options are the ones `commands.ts` gives `build`, which its help shows (`command-args.ts`).
 */

export interface BuildOptions {
  /** The application's directory: what `next build [dir]` would have been given. */
  readonly projectDir: string;
  readonly target?: 'cloudflare' | 'node' | undefined;
  /** Say what each part of the build took, and not only the whole. */
  readonly report?: boolean | undefined;
  readonly json?: boolean | undefined;
}

/** What `upwind build` was asked for: an answer about itself, or a build of this directory. */
export type BuildRequest =
  | { readonly answer: Answer }
  | { readonly answer: undefined; readonly options: BuildOptions };

export function parseBuildRequest(args: readonly string[]): BuildRequest {
  const given = parseCommandArgs('build', args);
  const { answer, positionals } = given;
  if (answer !== undefined) {
    return { answer };
  }
  if (positionals.length > 1) {
    throw new Error(
      `\`upwind build\` takes at most one directory, and was given ${positionals.length}`,
    );
  }
  const target = given.value('target');
  if (target !== undefined && target !== 'cloudflare' && target !== 'node') {
    throw new Error('`--target` must be `cloudflare` or `node`');
  }
  return {
    answer: undefined,
    options: {
      projectDir: path.resolve(positionals[0] ?? '.'),
      ...(target !== undefined && { target }),
      ...(given.flag('report') && { report: true }),
      ...(given.flag('json') && { json: true }),
    },
  };
}
