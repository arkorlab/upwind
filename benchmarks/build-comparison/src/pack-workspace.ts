/**
 * Packs this checkout's Upwind, as a release would publish it, for the benchmark to install.
 *
 *   node src/pack-workspace.ts --out <dir> [--repository <checkout>]
 *
 * The comparison's `upwind` target installs the release on npm, which is what a reader would
 * install. To measure a change before it is released, this writes the tarballs `pnpm pack` makes
 * of the four packages an application ends up with, the CLI, the adapter, and the core and
 * runtime both depend on, and `prepare.ts --upwind-tarballs <dir>` installs those instead.
 * It needs the repository's own dependencies installed and built (`pnpm install && pnpm build`).
 * `--repository` packs another checkout, for a branch that does not carry this benchmark.
 *
 * `workspace.json` beside the tarballs lists the ones made by this run, and only those are
 * installed: whatever else the directory holds is left where it is.
 */
import { execFileSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { BENCH_ROOT } from './lib/workspace.ts';

/** In dependency order, though the order does not matter to what is packed. */
const PACKAGES = ['core', 'runtime', 'adapter', 'upwind'];

export const TARBALL_MANIFEST = 'workspace.json';

export interface TarballManifest {
  readonly commit: string;
  readonly dirty: boolean;
  readonly packedAt: string;
  readonly tarballs: readonly string[];
}

const { values } = parseArgs({
  options: { out: { type: 'string' }, repository: { type: 'string' } },
});
if (values.out === undefined) {
  process.stderr.write('usage: node src/pack-workspace.ts --out <dir> [--repository <checkout>]\n');
  process.exit(2);
}
const repository = path.resolve(values.repository ?? path.join(BENCH_ROOT, '..', '..'));
const out = path.resolve(values.out);
await mkdir(out, { recursive: true });
// What an earlier run listed is about to be packed over, under the same names. Should a package
// fail to pack, there is to be no list, rather than one that names the wrong commit.
await rm(path.join(out, TARBALL_MANIFEST), { force: true });

function pack(name: string): string {
  const printed = execFileSync('pnpm', ['pack', '--json', '--pack-destination', out], {
    cwd: path.join(repository, 'packages', name),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, UPWIND_TELEMETRY_DISABLED: '1' },
  });
  // A package's own `prepack` may print before the JSON does.
  const { filename } = JSON.parse(printed.slice(printed.indexOf('{'))) as { filename: string };
  return path.basename(filename);
}

const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim();
const manifest: TarballManifest = {
  commit: git('rev-parse', 'HEAD'),
  dirty: git('status', '--porcelain', '--', 'packages') !== '',
  packedAt: new Date().toISOString(),
  tarballs: PACKAGES.map((name) => pack(name)),
};
await writeFile(path.join(out, TARBALL_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
process.stdout.write(
  `packed ${manifest.tarballs.join(', ')} from ${manifest.commit}${manifest.dirty ? ' with uncommitted changes' : ''} into ${out}\n`,
);
