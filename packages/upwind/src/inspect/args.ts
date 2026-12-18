import path from 'node:path';
import { parseArgs } from 'node:util';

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
  | { readonly answer: 'help' | 'version' }
  | { readonly answer: undefined; readonly options: InspectOptions };

export function parseInspectRequest(args: readonly string[]): InspectRequest {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      'env-file': { type: 'string', multiple: true },
      json: { type: 'boolean' },
    },
    allowPositionals: true,
    strict: true,
  });
  if (values.help === true) {
    return { answer: 'help' };
  }
  if (values.version === true) {
    return { answer: 'version' };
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
      envFiles: (values['env-file'] ?? []).map((file) => path.resolve(file)),
      json: values.json === true,
    },
  };
}
