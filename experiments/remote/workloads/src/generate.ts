/**
 * Writes an application, installs it, and makes a Git repository of it, ready for worktrees.
 *
 *     node src/generate.ts <directory> --size small|medium|large|xlarge [--seed 1] [--no-install]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { type App, appFiles, routesOf } from './app/files.ts';
import { isSize, SHAPES } from './app/shape.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    size: { type: 'string', default: 'small' },
    seed: { type: 'string', default: '1' },
    install: { type: 'boolean', default: true },
  },
  allowNegative: true,
});
const [directory] = positionals;
if (directory === undefined) throw new Error('name the directory to write the application to');
if (!isSize(values.size)) throw new Error(`--size is one of ${Object.keys(SHAPES).join(', ')}`);
const root = path.resolve(directory);
if (existsSync(root) && readdirSync(root).length > 0) {
  throw new Error(`${root} is not empty: an application is written to a new directory`);
}

const app: App = { name: `workload-${values.size}`, seed: Number(values.seed), shape: SHAPES[values.size] };
let files = 0;
let bytes = 0;
for (const file of appFiles(app)) {
  const target = path.join(root, file.path);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, file.text);
  files += 1;
  bytes += Buffer.byteLength(file.text);
}

const run = (command: string, ...args: string[]): void => {
  execFileSync(command, args, { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
};
if (values.install) run('pnpm', 'install');
run('git', 'init', '--quiet', '--initial-branch=main');
run('git', 'add', '--all');
// An identity of its own: this repository is a fixture, and nobody's work.
const identity = ['-c', 'user.name=workload', '-c', 'user.email=workload@localhost'];
run('git', ...identity, '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', app.name);

const routes = routesOf(app);
console.log(
  JSON.stringify({ app: app.name, root, routes: routes.length, files, sourceMib: +(bytes / 2 ** 20).toFixed(2) }),
);
