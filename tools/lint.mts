/**
 * `pnpm lint`: every package, in three processes one after another, because type-aware linting of
 * the whole workspace in one runs out of an 8 GB heap, twelve minutes in. Given arguments, it is one
 * process with them: over what they name, or over the whole workspace where they name nothing, as
 * the last of the three parts CI lints side by side does (`ci.yaml`).
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const ESLINT = path.join(ROOT, 'node_modules/eslint/bin/eslint.js');
/** What the first two lint, and the last leaves out. */
const PARTS = [
  ['packages/adapter', 'packages/runtime'],
  ['packages/cache', 'packages/local'],
] as const;

function passes(args: readonly string[]): boolean {
  const { status } = spawnSync(
    process.execPath,
    ['--max-old-space-size=8192', ESLINT, '--max-warnings', '0', ...args],
    { cwd: ROOT, stdio: 'inherit' },
  );
  return status === 0;
}

const given = process.argv.slice(2);
const rest = PARTS.flat().flatMap((directory) => ['--ignore-pattern', `${directory}/**`]);
const runs = given.length > 0 ? [given] : [...PARTS, rest];
// All of them, whatever the first finds: one process would say everything there is to fix as well.
const failed = runs.filter((args) => !passes(args));
process.exitCode = failed.length > 0 ? 1 : 0;
