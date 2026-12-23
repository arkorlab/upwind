/**
 * Packs this checkout's Upwind, as a release would publish it, for the benchmark to install.
 *
 *   node src/pack-workspace.ts --out <dir>
 *
 * The comparison's `upwind` target installs the release on npm, which is what a reader would
 * install. To measure a change before it is released, this writes the tarballs `pnpm pack` makes
 * of the four packages an application ends up with — the CLI, the adapter, and the core and
 * runtime both depend on — and `prepare.ts --upwind-tarballs <dir>` installs those instead.
 * It needs the repository's own dependencies installed and built (`pnpm install && pnpm build`).
 */
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { BENCH_ROOT } from './lib/workspace.ts';

const REPOSITORY = path.join(BENCH_ROOT, '..', '..');
/** In dependency order, though the order does not matter to what is packed. */
const PACKAGES = ['core', 'runtime', 'adapter', 'upwind'];

export const TARBALL_MANIFEST = 'workspace.json';

export interface TarballManifest {
  readonly commit: string;
  readonly dirty: boolean;
  readonly packedAt: string;
  readonly tarballs: readonly string[];
}

async function tarballsIn(directory: string): Promise<string[]> {
  return (await readdir(directory)).filter((file) => file.endsWith('.tgz')).sort();
}

const { values } = parseArgs({ options: { out: { type: 'string' } } });
if (values.out === undefined) {
  process.stderr.write('usage: node src/pack-workspace.ts --out <dir>\n');
  process.exit(2);
}
const out = path.resolve(values.out);
await mkdir(out, { recursive: true });
// Tarballs of an earlier packing would be installed beside the new ones. Only those are removed:
// the directory is the caller's, and whatever else is in it is not this script's to delete.
for (const stale of await tarballsIn(out)) {
  await unlink(path.join(out, stale));
}
for (const name of PACKAGES) {
  execFileSync('pnpm', ['pack', '--pack-destination', out], {
    cwd: path.join(REPOSITORY, 'packages', name),
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, UPWIND_TELEMETRY_DISABLED: '1' },
  });
}
const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd: REPOSITORY, encoding: 'utf8' }).trim();
const manifest: TarballManifest = {
  commit: git('rev-parse', 'HEAD'),
  dirty: git('status', '--porcelain', '--', 'packages') !== '',
  packedAt: new Date().toISOString(),
  tarballs: await tarballsIn(out),
};
await writeFile(path.join(out, TARBALL_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
process.stdout.write(
  `packed ${manifest.tarballs.join(', ')} from ${manifest.commit}${manifest.dirty ? ' with uncommitted changes' : ''} into ${out}\n`,
);
