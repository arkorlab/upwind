import { createHash } from 'node:crypto';
import { link, lstat, mkdir, readdir, readFile, rename } from 'node:fs/promises';
import path from 'node:path';

import { compareCodeUnits } from '@stayingupwind/core/util';

export interface GenerationInventory {
  readonly directories: readonly string[];
  readonly files: readonly string[];
}

async function present(entry: string, directory: boolean): Promise<boolean> {
  try {
    const status = await lstat(entry);
    return directory ? status.isDirectory() : status.isFile();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw error;
  }
}

export async function completeGeneration(
  directory: string,
  inventory: GenerationInventory,
): Promise<boolean> {
  // Check parents before children so a symlink cannot stand in for an owned snippets tree.
  if (!(await present(directory, true))) return false;
  for (const name of inventory.directories) {
    if (!(await present(path.join(directory, name), true))) return false;
  }
  for (const name of inventory.files) {
    if (!(await present(path.join(directory, name), false))) return false;
  }
  return true;
}

async function installMissing(
  source: string,
  destination: string,
  directory: boolean,
): Promise<void> {
  if (await present(destination, directory)) return;
  try {
    if (directory) await mkdir(destination);
    else await link(source, destination);
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code !== 'EEXIST' ||
      !(await present(destination, directory))
    )
      throw error;
  }
}

/** Include bindgen's optional nested snippets and all the bundler-specific imports. Return the
 * inventory from staging so an interrupted cleanup cannot redefine which outputs are required. */
export async function publishGeneration(
  staging: string,
  output: string,
): Promise<{ directory: string; inventory: GenerationInventory }> {
  const hash = createHash('sha256');
  const entries = await readdir(staging, { recursive: true, withFileTypes: true });
  function names(directory: boolean): string[] {
    return entries
      .filter((entry) => (directory ? entry.isDirectory() : entry.isFile()))
      .map((entry) => path.relative(staging, path.join(entry.parentPath, entry.name)))
      .toSorted(compareCodeUnits);
  }
  const inventory: GenerationInventory = { directories: names(true), files: names(false) };
  for (const file of inventory.files) {
    hash.update(file.split(path.sep).join('/')).update('\0');
    const contents = await readFile(path.join(staging, file));
    hash.update(createHash('sha256').update(contents).digest());
  }
  const directory = path.join(output, hash.digest('hex'));
  try {
    await rename(staging, directory);
  } catch (error) {
    // A concurrent publisher may have won, or a cleanup may have removed individual files.
    // Add missing outputs without replacing intact files another build may already have open.
    const code = (error as NodeJS.ErrnoException).code;
    if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(code ?? '') || !(await present(directory, true)))
      throw error;
    for (const name of inventory.directories)
      await installMissing(path.join(staging, name), path.join(directory, name), true);
    for (const name of inventory.files)
      await installMissing(path.join(staging, name), path.join(directory, name), false);
  }
  return { directory, inventory };
}
