import { type BigIntStats, lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';

import { isUnder } from '../fs.ts';
import type { PreparedEntry, RustRouteScan } from './entries.ts';

const CARGO_MANIFEST = 'Cargo.toml';
const BUILD_DIRECTORIES = new Set(['.arkor', '.git', '.next', '.upwind', 'node_modules']);
const UNAVAILABLE_WATCH_PATH = new Set(['EACCES', 'ENOENT', 'ENOTDIR', 'EPERM']);
// publish() writes a randomUUID()-named sibling before linking or renaming it into place.
const ENTRY_TEMPORARY =
  /^\.upwind-[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\.tmp$/u;
const ENTRY_RECOVERY =
  /^_upwind-recovery-[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/u;
export function generatedEntryStagingFile(name: string): boolean {
  return ENTRY_TEMPORARY.test(name) || ENTRY_RECOVERY.test(name);
}

export function fileStamp(info: BigIntStats | undefined): string | undefined {
  return info?.isFile() === true ? `${info.ino}/${info.ctimeNs}/${info.size}` : undefined;
}

export function directoryIdentity(directory: string): string | undefined {
  try {
    const info = statSync(directory, { bigint: true, throwIfNoEntry: false });
    if (info?.isDirectory() === true) return `${info.dev}/${info.ino}`;
  } catch {
    // An inaccessible or moved directory can be watched from its closest surviving ancestor.
  }
  return undefined;
}

export function existingDirectory(file: string): boolean {
  try {
    return lstatSync(file, { throwIfNoEntry: false })?.isDirectory() === true;
  } catch {
    // Permissions and parent directories can change between the event and lstat.
    return false;
  }
}

/** A Pages Router project can acquire either app root after startup. Watch only project-local
 * parents and only for their candidate children, even if src is a symlink. */
export function appWatchDirectories(projectDir: string, scan: RustRouteScan): Iterable<string> {
  if (scan.directories.size > 0) return scan.directories;
  const src = path.join(projectDir, 'src');
  try {
    if (
      directoryIdentity(src) !== undefined &&
      isUnder(realpathSync(projectDir), realpathSync(src))
    )
      return [projectDir, src];
  } catch {
    // A moved src directory is rediscovered from the project root.
  }
  return [projectDir];
}

/** An atomic save can rename the same source on every failed build. Only a change in route
 * membership needs independent discovery after the source retry limit. */
export function routeMembershipChanged(
  file: string,
  event: string,
  scan: RustRouteScan,
  observed: Map<string, boolean>,
): boolean {
  if (event !== 'rename') return false;
  const name = path.basename(file);
  // Native route and page declarations can introduce or remove a conflict. Cargo's files
  // affect compilation but do not change which directory owns the route.
  if (name !== 'route.rs') return name !== CARGO_MANIFEST && name !== 'Cargo.lock';
  const present = inputStamp(file) !== undefined;
  const previous = observed.get(file) ?? scan.entries.has(file);
  observed.set(file, present);
  return previous !== present;
}

export function inputStamp(input: string): string | undefined {
  try {
    const info = lstatSync(input, { bigint: true, throwIfNoEntry: false });
    if (info?.isSymbolicLink() === true) return `link/${info.ino}/${info.ctimeNs}`;
    return info?.isDirectory() === true ? `dir/${info.ino}/${info.ctimeNs}` : fileStamp(info);
  } catch {
    return undefined;
  }
}

export function consumesRustInput(entry: PreparedEntry, changes: ReadonlySet<string>): boolean {
  for (const file of changes) {
    if (entry.inputs.has(file) || entry.directoryInputs.some((dir) => isUnder(dir, file)))
      return true;
  }
  return false;
}

/** A newly introduced source can change before its first scan publishes a Cargo graph. */
export function changedRouteConsumers(
  scan: RustRouteScan,
  changes: ReadonlySet<string>,
): { healthy: boolean; failed: boolean } {
  let healthy = false;
  let failed = false;
  for (const entry of scan.entries.values()) {
    if (!consumesRustInput(entry, changes)) continue;
    if (entry.failed) failed = true;
    else healthy = true;
  }
  return { healthy, failed: failed || !healthy };
}

/** Keep the first known-input confirmation independent of speculative churn. If the same input
 * changes again after the last probe has read it, confirm the newest save once. A file rewritten
 * on every probe cannot prolong this bounded burst. */
export function trackedInputConfirmations(inputs: ReadonlySet<string>, limit: number) {
  const original = new Set(inputs);
  const observed = new Map<string, Set<number>>();
  return (file: string, remaining: number, probing: boolean): boolean => {
    if (original.delete(file)) {
      observed.set(file, new Set(probing ? [remaining] : []));
      return true;
    }
    const probes = observed.get(file);
    if (probes === undefined) return false;
    if (probing) probes.add(remaining);
    if (remaining !== 0 || probes.size >= limit) return false;
    observed.delete(file);
    return true;
  };
}

export function requiresInputCheck(input: string, scan: RustRouteScan): boolean {
  const entry = scan.entries.get(input);
  return entry === undefined || inputStamp(input) !== entry.sourceStamp;
}

export function sourceInput(file: string, scan: RustRouteScan): boolean {
  // A new route can invalidate its own source stamp before its first Cargo graph is published.
  return (
    scan.sourceInputs.has(file) ||
    (path.basename(file) === 'route.rs' && scan.directories.has(path.dirname(file)))
  );
}

export function repairParents(next: RustRouteScan): Set<string> {
  const parents = new Set<string>();
  for (const entry of next.entries.values()) {
    if (!entry.failed) continue;
    for (const input of entry.inputs) {
      if (path.basename(input) === CARGO_MANIFEST) parents.add(path.dirname(input));
    }
    // A build.rs failure can omit a new file beside one of its previously traced assets.
    // Keep configuration-only parents (including Cargo home) limited to their exact inputs.
    for (const asset of entry.assetInputs) parents.add(path.dirname(asset));
  }
  return parents;
}

export function hasFailedRustRoute(scan: RustRouteScan): boolean {
  for (const entry of scan.entries.values()) if (entry.failed) return true;
  return false;
}

/** Watch each source/input parent so replacing a file atomically keeps its watcher alive. */
export function rustWatchDirectories(
  scan: RustRouteScan,
  appDirectories: Iterable<string>,
): Set<string> {
  const directories = new Set([...scan.recoveryDirectories, ...scan.inputDirectories]);
  for (const dir of appDirectories) directories.add(dir);
  for (const input of scan.inputs) {
    if (!generatedTree(input, scan)) directories.add(path.dirname(input));
  }
  return directories;
}

export function watchPathUnavailable(error: unknown): boolean {
  return UNAVAILABLE_WATCH_PATH.has((error as NodeJS.ErrnoException).code ?? '');
}

/** A moved app subtree is already recursively discovered. Read just the immediate entries of
 * its newly attached watches so a populated subtree can repair an unreported build.rs input. */
export function hasRegularFile(directory: string, accepts: (name: string) => boolean): boolean {
  try {
    return readdirSync(directory, { withFileTypes: true }).some(
      (file) => file.isFile() && accepts(file.name),
    );
  } catch (error) {
    if (!watchPathUnavailable(error)) throw error;
    return false;
  }
}

export function appDeclaration(
  scan: RustRouteScan,
  directory: string,
  name: string,
  extensions: readonly string[],
): boolean {
  if (!scan.directories.has(directory)) return false;
  if (name === 'route.rs') return true;
  if (!scan.entries.has(path.join(directory, 'route.rs'))) return false;
  return (
    name === CARGO_MANIFEST ||
    name === 'Cargo.lock' ||
    name === 'route.go' ||
    extensions.some((extension) => name === `page.${extension}` || name === `route.${extension}`)
  );
}

export function discoverableAppDirectory(directory: string, distDir: string): boolean {
  const name = path.basename(directory);
  return !name.startsWith('_') && !BUILD_DIRECTORIES.has(name) && directory !== distDir;
}

export function conventionalBuildDirectory(name: string): boolean {
  return name === 'target' || BUILD_DIRECTORIES.has(name);
}

export function generatedTree(file: string, scan: RustRouteScan): boolean {
  return scan.generatedDirectories.some((dir) => file === dir || isUnder(dir, file));
}

/** Explicit Cargo directory inputs can themselves be named 'target'. Prune conventional build
 * directories during recursive discovery and keep the project's own outputs outside all watches. */
async function collectWatchTree(
  directory: string,
  watched: Set<string>,
  scan: RustRouteScan,
): Promise<void> {
  if (watched.has(directory) || generatedTree(directory, scan)) return;
  try {
    if (!(await lstat(directory)).isDirectory()) return;
    const children = await readdir(directory, { withFileTypes: true });
    watched.add(directory);
    for (const child of children) {
      // Dirent.isDirectory excludes symlinks and prevents cycles or escaping the declared tree.
      if (child.isDirectory() && !conventionalBuildDirectory(child.name))
        await collectWatchTree(path.join(directory, child.name), watched, scan);
    }
  } catch (error) {
    if (!watchPathUnavailable(error)) throw error;
  }
}

export async function collectDependencyDirectories(scan: RustRouteScan): Promise<void> {
  for (const entry of scan.entries.values()) {
    for (const dir of entry.directoryInputs)
      await collectWatchTree(dir, scan.inputDirectories, scan);
    if (!entry.failed) continue;
    for (const input of entry.inputs) {
      if (input.endsWith('.rs') && !scan.directories.has(path.dirname(input)))
        await collectSourceDirectory(input, scan);
    }
  }
}

/** Diagnostics also name absent modules. Watch those exact paths, and only recurse through an
 * existing local source's directory to discover further Rust modules. */
async function collectSourceDirectory(input: string, scan: RustRouteScan): Promise<void> {
  try {
    if ((await lstat(input)).isFile())
      await collectWatchTree(path.dirname(input), scan.recoveryDirectories, scan);
  } catch (error) {
    if (!watchPathUnavailable(error)) throw error;
  }
}

/** Cargo's depfile can name a directory verbatim for build.rs rerun-if-changed directives. */
export async function directoryInputs(files: ReadonlySet<string>): Promise<string[]> {
  const directories: string[] = [];
  for (const file of files) {
    try {
      if ((await lstat(file)).isDirectory()) directories.push(file);
    } catch (error) {
      if (!watchPathUnavailable(error)) throw error;
    }
  }
  return directories;
}
