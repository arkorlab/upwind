import path from 'node:path';

import { type Answer, parseCommandArgs } from '../command-args.ts';

/**
 * What `upwind inspect` understands: the path to ask, the project whose build serves it, each
 * `--env-file` whose variables join the secrets its Functions are given, as a preview's do, and
 * `--json`.
 *
 * Strict, like the other commands' parsers: a flag this does not implement is an error rather than
 * an inspection that ignored it.
 */

export interface InspectOptions {
  /** The path to ask, from `/`: a path of the build served here, never a URL. */
  readonly path: string;
  readonly projectDir: string;
  /** Files of secrets, in the order given; a later one wins. */
  readonly envFiles: readonly string[];
  /** Print one JSON result on stdout, and everything else on stderr (`output.ts`). */
  readonly json: boolean;
}

export type InspectRequest =
  | { readonly answer: Answer }
  | { readonly answer: undefined; readonly options: InspectOptions };

export function parseInspectRequest(args: readonly string[]): InspectRequest {
  const given = parseCommandArgs('inspect', args);
  const { answer, positionals } = given;
  if (answer !== undefined) {
    return { answer };
  }
  const [asked, directory = '.', ...rest] = positionals;
  if (asked === undefined) {
    throw new Error('`upwind inspect` takes the path to ask, such as `upwind inspect /blog`');
  }
  if (rest.length > 0) {
    throw new Error(
      `\`upwind inspect\` takes a path and at most one directory, and was given ${String(positionals.length)} arguments`,
    );
  }
  return {
    answer: undefined,
    options: {
      path: asked,
      projectDir: path.resolve(directory),
      envFiles: given.values('env-file').map((file) => path.resolve(file)),
      json: given.flag('json'),
    },
  };
}
