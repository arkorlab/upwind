import path from 'node:path';

import { type Answer, parseCommandArgs } from '../command-args.ts';

/**
 * What `upwind build` understands: a directory, the runtime target and the bundler.
 *
 * `next build`'s own flags — `--debug`, `--profile`, `--no-lint` — are not forwarded. They are not
 * quietly accepted either: `parseArgs` in strict mode refuses what this does not implement, so a flag
 * that would have changed a build is an error rather than a build that ignored it. A project that
 * needs one runs `next build` itself; the `next.config` a scaffolded project has names the adapter,
 * so that build produces the same bundle this one does.
 *
 * `--webpack` is the one that is forwarded, because the build a project runs itself is not the same
 * build: it names no cache host (`cacheHostEnv` in `run.ts`), so nothing in it is revalidated, and
 * `upwind deploy` takes no build but its own. Next.js 16 stops a Turbopack build of a project whose
 * `next.config` has a `webpack` function and tells its reader to pass `--webpack`; refused here, that
 * project could be previewed without a cache and not deployed at all.
 *
 * The options are the ones `commands.ts` gives `build`, which its help shows (`command-args.ts`).
 */

export interface BuildOptions {
  /** The application's directory: what `next build [dir]` would have been given. */
  readonly projectDir: string;
  readonly target?: 'cloudflare' | 'node' | undefined;
  /** Build with webpack, as `next build --webpack` does: Next.js's own default is Turbopack. */
  readonly webpack?: boolean | undefined;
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
      ...(given.flag('webpack') && { webpack: true }),
      ...(given.flag('report') && { report: true }),
      ...(given.flag('json') && { json: true }),
    },
  };
}
