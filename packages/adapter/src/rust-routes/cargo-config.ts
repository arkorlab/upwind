import { readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

import { parse, type TomlValue } from 'smol-toml';

import { exists } from '../fs.ts';

/** Cargo discovers configuration from its working directory and Cargo home. Keep the exact paths
 * that can change the effective configuration, including files a developer can create later. */
export async function recordCargoConfigInputs(cwd: string, inputs: Set<string>): Promise<void> {
  const directories = new Set<string>();
  let directory = await realpath(cwd);
  for (;;) {
    directories.add(path.join(directory, '.cargo'));
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  const configuredHome = process.env['CARGO_HOME'];
  const home =
    configuredHome === undefined || configuredHome === ''
      ? path.join(homedir(), '.cargo')
      : configuredHome;
  directories.add(path.resolve(cwd, home));

  const visited = new Set<string>();
  const ancestors = new Set<string>();
  async function visit(file: string): Promise<void> {
    inputs.add(file);
    if (visited.has(file)) return;
    visited.add(file);
    let resolved: string;
    let include: TomlValue | undefined;
    try {
      resolved = await realpath(file);
      if (ancestors.has(resolved) || !(await stat(resolved)).isFile()) return;
      inputs.add(resolved);
      include = parse(await readFile(resolved, 'utf8'))['include'];
    } catch {
      // Cargo reports missing required files and invalid TOML. A future edit can repair either.
      return;
    }
    if (!Array.isArray(include)) return;
    ancestors.add(resolved);
    for (const item of include) {
      const name = typeof item === 'object' && 'path' in item ? item['path'] : item;
      if (typeof name === 'string' && name.endsWith('.toml')) {
        await visit(path.resolve(path.dirname(file), name));
      }
    }
    ancestors.delete(resolved);
  }

  for (const dir of directories) {
    // Creating the legacy file shadows its .toml sibling. Removing it exposes the sibling again.
    const legacy = path.join(dir, 'config');
    inputs.add(legacy);
    await visit((await exists(legacy)) ? legacy : path.join(dir, 'config.toml'));
  }
}
