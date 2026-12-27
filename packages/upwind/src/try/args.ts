import path from 'node:path';

import { type Answer, parseCommandArgs } from '../command-args.ts';
import { refusalOfPath } from '../inspect/answer.ts';

/**
 * What `upwind try` understands: the project, the pages to ask beside the home page, the files of
 * variables the copy is given, whether the copy is kept, and `--json`.
 */

export interface TryOptions {
  readonly projectDir: string;
  /** Pages to ask, each a path from `/`; the home page is asked whatever is given. */
  readonly paths: readonly string[];
  /** Files of variables for the build and the pages, in the order given; a later one wins. */
  readonly envFiles: readonly string[];
  /** Whether the copy is left where it is once the run ends. */
  readonly keep: boolean;
  readonly json: boolean;
}

export type TryRequest =
  | { readonly answer: Answer }
  | { readonly answer: undefined; readonly options: TryOptions };

/** Each page is asked of a stack started for it: a site is `upwind preview --check`'s to ask. */
const MAX_PATHS = 20;

export function parseTryRequest(args: readonly string[]): TryRequest {
  const given = parseCommandArgs('try', args);
  const { answer, positionals } = given;
  if (answer !== undefined) {
    return { answer };
  }
  if (positionals.length > 1) {
    throw new Error(
      `\`upwind try\` takes at most one directory, and was given ${String(positionals.length)}`,
    );
  }
  const paths = given.values('path');
  const refused = paths.find((asked) => refusalOfPath(asked) !== undefined);
  if (refused !== undefined) {
    throw new Error('--path takes a path of the app, from "/", such as `--path /blog/hello`');
  }
  if (paths.length > MAX_PATHS) {
    throw new Error(`--path is taken ${String(MAX_PATHS)} times at most`);
  }
  return {
    answer: undefined,
    options: {
      projectDir: path.resolve(positionals[0] ?? '.'),
      paths,
      envFiles: given.values('env-file').map((file) => path.resolve(file)),
      keep: given.flag('keep'),
      json: given.flag('json'),
    },
  };
}
