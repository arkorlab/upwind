import path from 'node:path';
import { parseArgs } from 'node:util';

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
  | { readonly answer: 'help' | 'version' }
  | { readonly answer: undefined; readonly options: MigrateOptions };

export function parseMigrateRequest(args: readonly string[]): MigrateRequest {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      'dry-run': { type: 'boolean' },
      apply: { type: 'boolean' },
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
  if (positionals.length > 1) {
    throw new Error(
      `\`upwind migrate\` takes at most one directory, and was given ${String(positionals.length)}`,
    );
  }
  const dryRun = values['dry-run'] === true;
  const apply = values.apply === true;
  if (dryRun && apply) {
    throw new Error('--dry-run writes nothing and --apply writes the changes: give one');
  }
  return {
    answer: undefined,
    options: {
      projectDir: path.resolve(positionals[0] ?? '.'),
      dryRun,
      apply,
      json: values.json === true,
    },
  };
}
