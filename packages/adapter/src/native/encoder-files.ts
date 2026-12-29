import { readdir, realpath, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { manifestOf, packageFrom, withDependencies } from '../package-closure.ts';
import { MANIFEST, PACKAGES_DIR } from '../package-links.ts';

/**
 * The files of the image encoder the native server loads (`runtime/src/native/image-encoder.ts`):
 * `sharp`, found where Next.js finds it — from where `next` is installed, of which it is an optional
 * dependency — and every package it requires in turn, the binding for this platform and the
 * `libvips` that binding links against among them. They go into the artifact beside Next.js, as
 * `output: 'standalone'` carries them (`build/collect-build-traces.js` traces `sharp` with the
 * server), so an artifact moved off the machine it was built on still resizes images.
 *
 * Each package is listed by the path Node's lookup reaches it by — through the links a package
 * manager lays, `node_modules/.pnpm/next@…/node_modules/sharp` — so the copier lays the same links
 * in the artifact (`copyNativeFiles`), and the binding still finds `libvips` beside it. Nothing
 * where there is no `sharp` to find: the server then serves sources as they are, and says so.
 */

/**
 * Every file of the package at `reached`, by paths under it: its own, not those of a package
 * nested in it, which is found as a dependency if it is one. A link inside it to a directory is
 * walked as one, once.
 */
async function packageFiles(reached: string): Promise<string[]> {
  const files: string[] = [];
  const walked = new Set<string>();
  const walk = async (directory: string): Promise<void> => {
    const real = await realpath(directory);
    if (walked.has(real)) return;
    walked.add(real);

    const entries = await readdir(real, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === PACKAGES_DIR) continue;
      const file = path.join(directory, entry.name);

      const info = await stat(file);
      if (info.isDirectory()) await walk(file);
      else if (info.isFile()) files.push(file);
    }
  };
  await walk(reached);
  return files;
}

/** Where the project's Next.js finds `sharp`; nothing where it finds none. */
async function encoderPackage(projectDir: string): Promise<string | undefined> {
  let nextManifest: string;
  try {
    nextManifest = createRequire(path.join(projectDir, MANIFEST)).resolve(`next/${MANIFEST}`);
  } catch {
    return undefined;
  }
  return await packageFrom(path.dirname(nextManifest), 'sharp');
}

/** The release of the `sharp` the artifact carries, for what a build says of it (`warnOfEncoder`). */
export async function imageEncoderVersion(projectDir: string): Promise<string | undefined> {
  const sharp = await encoderPackage(projectDir);
  return sharp === undefined ? undefined : (await manifestOf(sharp)).version;
}

/** The encoder's files, from the project's own installation; none where it has no `sharp`. */
export async function imageEncoderFiles(projectDir: string): Promise<string[]> {
  const sharp = await encoderPackage(projectDir);
  if (sharp === undefined) return [];
  const files: string[] = [];
  const packages = await withDependencies([sharp]);
  for (const { reached } of packages) {
    files.push(...(await packageFiles(reached)));
  }
  return files;
}
