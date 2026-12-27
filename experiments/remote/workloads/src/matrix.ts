/**
 * Runs a list of runs, one after another: they are measurements, and would be of each other.
 *
 *     node src/matrix.ts configs/local.json --apps <directory> --out <directory>
 *
 * `--apps` holds an application for each size (`<directory>/medium`), written where there is none.
 * A run whose results are there already is skipped, so an interrupted list can be gone on with.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

interface Entry {
  readonly size: string;
  readonly scenario: string;
  /** Options of `run.ts`, by their names there. */
  readonly options: Readonly<Record<string, string | number>>;
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { apps: { type: 'string' }, out: { type: 'string' } },
});
const [config] = positionals;
if (config === undefined || values.apps === undefined || values.out === undefined) {
  throw new Error('node src/matrix.ts <config> --apps <directory> --out <directory>');
}
const node = (script: string, ...args: string[]): void => {
  spawnSync(process.execPath, [path.join(import.meta.dirname, script), ...args], { stdio: 'inherit' });
};

mkdirSync(values.out, { recursive: true });
for (const { size, scenario, options } of JSON.parse(readFileSync(config, 'utf8')) as Entry[]) {
  const limit = options['memory-limit-mib'];
  const name = [size, scenario, options['worktrees'] ?? 1, ...(limit === undefined ? [] : [`${limit}mib`])];
  const out = path.join(values.out, name.join('-'));
  if (existsSync(path.join(out, 'run.json'))) continue;
  const app = path.join(values.apps, size);
  if (!existsSync(app)) node('generate.ts', app, '--size', size);
  console.log(`${new Date().toISOString()} ${path.basename(out)}`);
  const args = Object.entries(options).flatMap(([option, value]) => [`--${option}`, String(value)]);
  node('run.ts', '--app', app, '--out', out, '--scenario', scenario, ...args);
}
