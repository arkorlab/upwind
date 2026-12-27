import path from 'node:path';

import { type Answer, parseCommandArgs } from '../command-args.ts';

/**
 * What `upwind migrate` (and `upwind init`, the same command) understands: the project, and how far
 * to go — `--dry-run` reads and says and writes nothing, `--apply` writes what it says without
 * asking, and with neither it asks on a terminal and writes nothing anywhere else. `--json` prints
 * the report as one JSON object, and writes only with `--apply`.
 */

export interface MigrateOptions {
  readonly projectDir: string;
  readonly dryRun: boolean;
  readonly apply: boolean;
  readonly json: boolean;
}

export type MigrateRequest =
  | { readonly answer: Answer }
  | { readonly answer: undefined; readonly options: MigrateOptions };

export function parseMigrateRequest(args: readonly string[]): MigrateRequest {
  const given = parseCommandArgs('migrate', args);
  const { answer, positionals } = given;
  if (answer !== undefined) {
    return { answer };
  }
  if (positionals.length > 1) {
    throw new Error(
      `\`upwind migrate\` takes at most one directory, and was given ${String(positionals.length)}`,
    );
  }
  const dryRun = given.flag('dry-run');
  const apply = given.flag('apply');
  if (dryRun && apply) {
    throw new Error('--dry-run writes nothing and --apply writes the changes: give one');
  }
  return {
    answer: undefined,
    options: {
      projectDir: path.resolve(positionals[0] ?? '.'),
      dryRun,
      apply,
      json: given.flag('json'),
    },
  };
}
