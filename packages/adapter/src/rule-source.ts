import { createRequire } from 'node:module';
import path from 'node:path';

import type { BuildContext } from './collect.ts';

/** The `source` of a rule of `next.config`, parsed. */

/** A parameter of a rule's `source`, as `path-to-regexp` parses it (`Key`). */
export interface Parameter {
  readonly name: string | number;
  readonly prefix: string;
  readonly suffix: string;
  readonly pattern: string;
  readonly modifier: string;
}
export type Token = string | Parameter;
/** Parses the `source` of one rule. */
export type ParseSource = (source: string) => readonly Token[];

const PATH_TO_REGEXP = 'next/dist/compiled/path-to-regexp';

/** What is asked of it. */
interface PathToRegexp {
  readonly parse: (source: string, options: { readonly delimiter: string }) => Token[];
}

export function isParameter(token: Token): token is Parameter {
  return typeof token !== 'string';
}

/**
 * Parses the rules of a build with the application's own copy of `path-to-regexp`, which is the one
 * that wrote their patterns, and is loaded for the first rule to be parsed.
 */
export function sourceParser({ projectDir }: Pick<BuildContext, 'projectDir'>): ParseSource {
  let loaded: PathToRegexp | undefined;
  return (source) => {
    loaded ??= createRequire(path.join(projectDir, 'package.json'))(PATH_TO_REGEXP) as PathToRegexp;
    return loaded.parse(source, { delimiter: '/' });
  };
}
