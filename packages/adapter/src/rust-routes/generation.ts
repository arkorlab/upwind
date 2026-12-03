import { createHash } from 'node:crypto';
import { link, lstat, readdir, readFile, rename } from 'node:fs/promises';
import path from 'node:path';

import { compareCodeUnits } from '@stayingupwind/core/util';

import { exists } from '../fs.ts';

export async function hasGeneratedModule(file: string): Promise<boolean> {
  try {
    return (await lstat(file)).isFile();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw error;
  }
}

/** Include bindgen's optional snippets as well as its JS and Wasm before publishing the directory. */
export async function publishGeneration(staging: string, output: string): Promise<string> {
  const hash = createHash('sha256');
  const files = (await readdir(staging, { recursive: true, withFileTypes: true }))
    .filter((file) => file.isFile())
    .map((file) => path.join(file.parentPath, file.name))
    .toSorted(compareCodeUnits);
  for (const file of files) {
    hash.update(path.relative(staging, file).split(path.sep).join('/')).update('\0');
    hash.update(
      createHash('sha256')
        .update(await readFile(file))
        .digest(),
    );
  }
  const directory = path.join(output, hash.digest('hex'));
  try {
    await rename(staging, directory);
  } catch (error) {
    // Two build processes can finish the same generation together.
    const code = (error as NodeJS.ErrnoException).code;
    if (
      !['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(code ?? '') ||
      !(await exists(directory)) ||
      !(await lstat(directory)).isDirectory()
    )
      throw error;
    // The generation can survive a cache cleanup that removed only its module. Link the
    // identical staged entry without overwriting a concurrent publisher's file.
    const module = path.join(directory, 'route.mjs');
    try {
      await link(path.join(staging, 'route.mjs'), module);
    } catch (installError) {
      if (
        (installError as NodeJS.ErrnoException).code !== 'EEXIST' ||
        !(await hasGeneratedModule(module))
      )
        throw installError;
    }
  }
  return directory;
}
