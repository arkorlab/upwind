import path from 'node:path';

import { packageManagerOf } from '@stayingupwind/telemetry';

import { shellPath } from './migrate/shell.ts';
import { buildAndPreview } from './migrate/steps.ts';
import { printable } from './printable.ts';

/** An escaped control character in a copied command would name a different directory. */
function directoryFrom(from: string, to: string): string {
  const relative = path.relative(from, to) || '.';
  return printable(relative) === relative && !/[\t\n\u{2028}\u{2029}]/u.test(relative)
    ? relative
    : '<path to the app>';
}

/** Keep the runner and directory the developer just used, including `upwind dev apps/site`. */
export function localChecks(projectDir: string): {
  readonly build: string;
  readonly check: string;
  readonly preview: string;
} {
  const { name } = packageManagerOf(process.env);
  const manager = name === 'pnpm' || name === 'yarn' || name === 'bun' ? name : 'npm';
  const cwd = process.cwd();
  const directory = directoryFrom(cwd, projectDir);
  // pnpm --filter runs scripts and binaries in the selected package. The person copying the
  // command is still at the workspace root, which may have no Upwind binary of its own.
  const from = process.env['INIT_CWD'];
  if (
    manager === 'pnpm' &&
    from !== undefined &&
    path.isAbsolute(from) &&
    path.relative(from, cwd) !== '' &&
    (process.env['npm_package_json'] === path.join(cwd, 'package.json') ||
      process.env['PNPM_PACKAGE_NAME'] !== undefined)
  ) {
    const run = `pnpm --dir ${shellPath(directoryFrom(from, cwd))} exec upwind`;
    const app = directory === '.' ? '' : ` ${shellPath(directory)}`;
    const preview = `${run} preview${app}`;
    return { build: `${run} build${app}`, check: `${preview} --check`, preview };
  }
  return buildAndPreview(manager, directory);
}
