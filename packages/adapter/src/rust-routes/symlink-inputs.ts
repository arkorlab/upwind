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
  readonly links: Map<string, { target: string; device: string; inode: string; changed: string }>;
  readonly graph: string;
  readonly components: Set<string>;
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
  const links: CargoLinks['links'] = new Map();
  const checked = new Set<string>();
  async function linkAt(file: string): Promise<string | undefined> {
    if (checked.has(file)) return links.get(file)?.target;
    checked.add(file);
    try {
      const target = await readlink(file);
      // A build can read a different destination even if the original link is restored.
      // Reading a link changes neither its inode nor its change time.
      const info = await lstat(file, { bigint: true });
      if (info.isSymbolicLink())
        links.set(file, {
          target,
          device: info.dev.toString(),
          inode: info.ino.toString(),
          changed: info.ctimeNs.toString(),
        });
    } catch (error) {
      // Regular and missing components are common, including optional Cargo configs.
      const code = (error as NodeJS.ErrnoException).code;
      if (
        !['EACCES', 'EINVAL', 'ELOOP', 'ENOENT', 'ENOTDIR', 'EPERM', 'UNKNOWN'].includes(code ?? '')
      )
        throw error;
    }
    return links.get(file)?.target;
  }
  for (const file of files) {
    const target = await targetOf(file, linkAt);
    if (target !== undefined) targets.set(file, target);
  }
  const ordered = [...links].toSorted(([left], [right]) => compareCodeUnits(left, right));
  const graph = createHash('sha256').update(JSON.stringify(ordered)).digest('hex');
  return { targets, links, graph, components: checked };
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

interface CargoLinkPlan {
  readonly cache: string | null;
  readonly isProvisional: () => boolean;
  readonly save: (found: CargoLinks, files: readonly string[]) => Promise<CargoLinkPlan | null>;
}

function privateCache(): string {
  return createHash('sha256').update(randomUUID()).digest('hex');
}

async function usableLinks(files: readonly string[]): Promise<CargoLinks | undefined> {
  try {
    return await cargoLinks(files);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENAMETOOLONG' || code === 'ERR_INVALID_ARG_VALUE') return undefined;
    throw error;
  }
}

/** A depfile can name an input for the first time after Cargo returns. A newly discovered
 * ordinary component that predates the build could not have replaced a symlink during it. */
async function changedDuringBuild(file: string, since: number): Promise<boolean> {
  try {
    return (await lstat(file)).ctimeMs >= since;
  } catch (error) {
    // A build script can name a missing rerun-if-changed path. Its nearest existing parent's
    // change time tells us whether the directory entry could have disappeared during the build.
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR')
      return changedDuringBuild(path.dirname(file), since);
    if (code === 'EACCES' || code === 'EPERM') return true;
    throw error;
  }
}

function linkPlan(
  file: string,
  previous: LinkState | null | undefined,
  before: CargoLinks,
  existing?: string | null,
): CargoLinkPlan {
  const selected = existing === undefined ? privateCache() : existing;
  let provisional = existing === undefined || (selected === null && previous === undefined);
  const since = Date.now();
  return {
    cache: selected,
    isProvisional: () => provisional,
    async save(found, files) {
      if (found.graph !== before.graph) return linkPlan(file, previous, found);
      for (const component of found.components) {
        if (!before.components.has(component) && (await changedDuringBuild(component, since)))
          return linkPlan(file, previous, found);
      }
      const state: LinkState = {
        paths: files.toSorted(compareCodeUnits),
        graph: found.graph,
        cache: selected,
      };
      const json = JSON.stringify(state);
      if (JSON.stringify(previous) === json) return null;
      const temp = `${file}.${randomUUID()}`;
      try {
        await writeFile(temp, json, { flag: 'wx' });
        await rename(temp, file);
        // Once visible in the state file, another process can already be using this cache.
        provisional = false;
      } finally {
        await rm(temp, { force: true });
      }
      return null;
    },
  };
}

/** Cargo compares the target's mtime with its artifact. A retarget to older data needs a fresh
 * Cargo fingerprint without cleaning shared builds or changing any project file or compiler flag. */
export async function prepareCargoLinks(
  output: string,
  seeds: readonly string[] = [],
): Promise<CargoLinkPlan> {
  const file = path.join(output, CACHE_STATE);
  const stored = await readState(file);
  let known: CargoLinks | undefined;
  if (stored) {
    // Development knows its optional Cargo configs before the build, even when the last
    // production graph omitted them. Snapshot those components now: unrelated writes in a
    // missing config’s parent cannot then be mistaken for a link that vanished during Cargo.
    const paths = new Set(stored.paths);
    for (const seed of seeds) paths.add(seed);
    known = await usableLinks([...paths]);
    if (!known && seeds.length > 0) known = await usableLinks(stored.paths);
  }
  const previous = stored && !known ? null : stored;
  // An invalid stored path invalidates its fingerprint. Invalid caller-supplied paths still
  // reach Cargo so its source diagnostic remains available to the development watcher.
  const start = known ?? (await usableLinks(seeds)) ?? (await cargoLinks([]));
  if (start.graph === previous?.graph) return linkPlan(file, previous, start, previous.cache);
  if (previous === undefined && start.links.size === 0)
    return linkPlan(file, previous, start, null);
  // Until a graph is published, each build owns its generation and can discard it on failure.
  return linkPlan(file, previous, start);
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
): Promise<{
  inputs: string[];
  assetInputs?: string[];
  sourceInputs?: string[];
  retry?: CargoLinkPlan;
}> {
  const intermediate = path.join(path.dirname(output), 'cargo-build');
  function external(file: string): boolean {
    return (
      file !== output &&
      file !== intermediate &&
      !isUnder(output, file) &&
      !isUnder(intermediate, file)
    );
  }
  for (const file of sources) inputs.add(file);
  for (const file of assets) inputs.add(file);
  const files = [...inputs].filter((file) => external(file));
  if (!development && plan === undefined) return { inputs: files };
  const found = await cargoLinks(files);
  const retry = await plan?.save(found, files);
  if (retry) return { inputs: files, retry };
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
