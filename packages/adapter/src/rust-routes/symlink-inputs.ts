import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readFile, readlink, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { compareCodeUnits } from '@stayingupwind/core/util';

import { isUnder } from '../fs.ts';

const MAX_LINKS = 40;
const CACHE_STATE = 'cargo-links.json';
const DIGEST = /^[\da-f]{64}$/u;

interface LinkState {
  readonly paths: string[];
  readonly graph: string;
  readonly cache: string | null;
}

interface CargoLinks {
  readonly targets: Map<string, string>;
  readonly links: Map<string, string>;
  readonly graph: string;
}

async function targetOf(
  file: string,
  linkAt: (name: string) => Promise<string | undefined>,
): Promise<string | undefined> {
  let resolved = path.parse(file).root;
  const pending = file.slice(resolved.length).split(path.sep).toReversed();
  let count = 0;
  while (pending.length > 0) {
    const part = pending.pop();
    if (part === undefined || part === '' || part === '.') continue;
    if (part === '..') {
      resolved = path.dirname(resolved);
      continue;
    }
    const component = path.join(resolved, part);
    const link = await linkAt(component);
    if (link === undefined) {
      resolved = component;
      continue;
    }
    count += 1;
    if (count > MAX_LINKS) return file;
    const root = path.parse(link).root;
    if (root !== '') resolved = root;
    pending.push(...link.slice(root.length).split(path.sep).toReversed());
  }
  return count === 0 ? undefined : resolved;
}

/** Follow only the components of Cargo's named inputs. Unlike realpath, readlink also exposes
 * intermediate links and the exact destination of a dangling link. No directory is enumerated. */
async function cargoLinks(files: readonly string[]): Promise<CargoLinks> {
  const targets = new Map<string, string>();
  const links = new Map<string, string>();
  const checked = new Set<string>();
  async function linkAt(file: string): Promise<string | undefined> {
    if (checked.has(file)) return links.get(file);
    checked.add(file);
    try {
      links.set(file, await readlink(file));
    } catch (error) {
      // Regular and missing components are common, including optional Cargo configs.
      const code = (error as NodeJS.ErrnoException).code;
      if (
        !['EACCES', 'EINVAL', 'ELOOP', 'ENOENT', 'ENOTDIR', 'EPERM', 'UNKNOWN'].includes(code ?? '')
      )
        throw error;
    }
    return links.get(file);
  }
  for (const file of files) {
    const target = await targetOf(file, linkAt);
    if (target !== undefined) targets.set(file, target);
  }
  const ordered = [...links].toSorted(([left], [right]) => compareCodeUnits(left, right));
  const graph = createHash('sha256').update(JSON.stringify(ordered)).digest('hex');
  return { targets, links, graph };
}

/** Undefined is a new cache. Null marks a damaged regular file whose old build cannot be trusted. */
async function readState(file: string): Promise<LinkState | null | undefined> {
  let handle;
  try {
    if (!(await lstat(file)).isFile())
      throw new Error(`Rust link state must be a regular file: ${file}`);
    // eslint-disable-next-line no-bitwise -- native flags guard a concurrent replacement with a symlink or FIFO.
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    if (!(await handle.stat()).isFile())
      throw new Error(`Rust link state must be a regular file: ${file}`);
    const text = await readFile(handle, 'utf8');
    let state: LinkState | null;
    try {
      state = JSON.parse(text) as LinkState | null;
    } catch {
      return null;
    }
    if (
      state === null ||
      !Array.isArray(state.paths) ||
      state.paths.some((item) => typeof item !== 'string' || !path.isAbsolute(item)) ||
      typeof state.graph !== 'string' ||
      !DIGEST.test(state.graph) ||
      (state.cache !== null && (typeof state.cache !== 'string' || !DIGEST.test(state.cache)))
    )
      return null;
    return state;
  } finally {
    await handle.close();
  }
}

/** Cargo compares the target's mtime with its artifact. A retarget to older data needs a fresh
 * Cargo fingerprint without cleaning shared builds or changing any project file or compiler flag. */
export async function prepareCargoLinks(output: string): Promise<{
  cache: string | null;
  save: (found: CargoLinks, files: readonly string[]) => Promise<void>;
}> {
  const file = path.join(output, CACHE_STATE);
  const previous = await readState(file);
  const start = previous && (await cargoLinks(previous.paths));
  // Revisiting an older layout cannot reuse its historical build: an inactive target may
  // have been replaced with new bytes and an old mtime. Concurrent builds that see the same
  // transition still agree on the same directory.
  let cache = previous?.cache ?? null;
  if (previous === null) {
    // The same corruption can recur after the inputs change. Recover in a fresh private
    // directory and publish valid metadata only after the build succeeds.
    cache = createHash('sha256').update(randomUUID()).digest('hex');
  } else if (previous && start && start.graph !== previous.graph) {
    cache = createHash('sha256')
      .update(previous.cache ?? 'initial')
      .update(previous.graph)
      .update(start.graph)
      .digest('hex');
  }
  return {
    cache,
    async save(found, files) {
      // Remember ordinary inputs too: replacing a regular file with a link to older data
      // must invalidate Cargo's cached build before we invoke it again.
      // If a tracked link moved during compilation, keep the earlier state so the next refresh
      // can select the correct cache even if this build finishes after another dev process.
      if (start && (await cargoLinks(previous.paths)).graph !== start.graph) return;
      const state: LinkState = {
        paths: files.toSorted(compareCodeUnits),
        graph: found.graph,
        cache,
      };
      const json = JSON.stringify(state);
      if (JSON.stringify(previous) === json) return;
      const temp = `${file}.${randomUUID()}`;
      try {
        await writeFile(temp, json, { flag: 'wx' });
        await rename(temp, file);
      } finally {
        await rm(temp, { force: true });
      }
    },
  };
}

export interface CargoInputs {
  readonly inputs: Set<string>;
  readonly assets: Set<string>;
  readonly sources: Set<string>;
}

async function regularAssets(
  files: readonly string[],
  assets: ReadonlySet<string>,
): Promise<string[]> {
  const result: string[] = [];
  for (const file of files) {
    if (!assets.has(file) || ['Cargo.lock', 'Cargo.toml'].includes(path.basename(file))) continue;
    try {
      if ((await stat(file)).isFile()) result.push(file);
    } catch {
      /* Missing or inaccessible inputs remain exact watches. */
    }
  }
  return result;
}

export async function watchedCargoInputs(
  output: string,
  { inputs, assets, sources }: CargoInputs,
  plan: Awaited<ReturnType<typeof prepareCargoLinks>> | undefined,
  development: boolean,
): Promise<{ inputs: string[]; assetInputs?: string[]; sourceInputs?: string[] }> {
  const intermediate = path.join(path.dirname(output), 'cargo-build');
  function external(file: string): boolean {
    return (
      file !== output &&
      file !== intermediate &&
      !isUnder(output, file) &&
      !isUnder(intermediate, file)
    );
  }
  if (sources !== inputs) for (const file of sources) inputs.add(file);
  for (const file of assets) inputs.add(file);
  const files = [...inputs].filter((file) => external(file));
  if (!development && plan === undefined) return { inputs: files };
  const found = await cargoLinks(files);
  await plan?.save(found, files);
  if (!development) return { inputs: files };
  const watched = new Set(files);
  for (const link of found.links.keys()) if (external(link)) watched.add(link);
  // Keep resolved aliases exact. A source's physical target still qualifies for source-edit
  // retries, but adding an alias does not expand speculative sibling recovery to another tree.
  const declared = new Set([...sources].filter((file) => external(file)));
  for (const [source, target] of found.targets) {
    if (!external(target)) continue;
    watched.add(target);
    if (sources.has(source)) declared.add(target);
  }
  return {
    inputs: [...watched],
    assetInputs: await regularAssets(files, assets),
    sourceInputs: [...declared],
  };
}
