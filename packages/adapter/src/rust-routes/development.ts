import { type FSWatcher, lstatSync, statSync, watch } from 'node:fs';
import path from 'node:path';

import {
  conventionalBuildDirectory,
  generatedTree,
  prepareRustRoutes,
  RUST_ROUTE_ENTRY,
  RUST_ROUTE_EXTENSION,
  type RustRouteScan,
  watchPathUnavailable,
} from './entries.ts';

const DEBOUNCE_MS = 50;
// publish() writes a randomUUID()-named sibling before linking or renaming it into place.
const ENTRY_TEMPORARY =
  /^\.upwind-[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\.tmp$/u;
const sessions = new Map<string, () => void>();

function directoryIdentity(directory: string): string | undefined {
  try {
    const info = statSync(directory, { bigint: true, throwIfNoEntry: false });
    if (info?.isDirectory() === true) return `${info.dev}/${info.ino}`;
  } catch {
    // An inaccessible or moved directory can be watched from its closest surviving ancestor.
  }
  return undefined;
}

function existingDirectory(file: string): boolean {
  try {
    return lstatSync(file, { throwIfNoEntry: false })?.isDirectory() === true;
  } catch {
    // Permissions and parent directories can change between the event and lstat.
    return false;
  }
}

/** Next watches the generated JS. Rust sources and Cargo's other inputs can be outside that
 * module graph; watch their directories so an editor replacing a file atomically is observed. */
export function watchRustRoutes(
  projectDir: string,
  extensions: readonly string[],
  initial: RustRouteScan,
): () => void {
  sessions.get(projectDir)?.();
  const watchers = new Map<string, { watcher: FSWatcher; identity: string }>();
  const suspended = new Set<string>();
  let wantedDirectories = new Set<string>();
  let missingBranches = new Set<string>();
  let scan = initial;
  let hasFailedRoutes = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let refreshTask: Promise<void> | undefined;
  let pending = false;
  let changedPaths: Set<string> | undefined = new Set();
  let closed = false;

  function discoverUnknown(directory: string, event: string): boolean {
    const app = scan.directories.has(directory);
    const rename = event === 'rename' && (app || hasFailedRoutes);
    return rename || (hasFailedRoutes && (app || scan.recoveryDirectories.has(directory)));
  }

  function ignoreEvent(directory: string, file: string, name: string): boolean {
    if (scan.generatedDirectories.includes(file)) return true;
    if (name === RUST_ROUTE_ENTRY && scan.directories.has(directory)) return true;
    if (scan.inputs.has(file)) return false;
    if (ENTRY_TEMPORARY.test(name) && scan.entries.has(path.join(directory, 'route.rs')))
      return true;
    // Ordinary files can share any of Cargo's conventional output directory names. A removed file
    // may also have been atomically replaced by an editor; invalidate when its type is unknown.
    return (
      conventionalBuildDirectory(name) &&
      !(name === 'target' && scan.directories.has(directory)) &&
      existingDirectory(file)
    );
  }

  function changed(directory: string, event: string, name: string | null): void {
    if (name === null) {
      scheduleFullRefresh();
      return;
    }
    const file = path.join(directory, name);
    if (missingBranches.has(file)) {
      suspended.clear();
      scheduleFullRefresh();
      return;
    }
    // A fallback ancestor is watched only for the missing path, even if a build has failed.
    if (!wantedDirectories.has(directory)) return;
    if (ignoreEvent(directory, file, name)) return;
    if (
      name === 'Cargo.toml' ||
      name === 'Cargo.lock' ||
      (event === 'rename' && scan.directories.has(file))
    ) {
      scheduleFullRefresh();
    } else if (scan.inputs.has(file) || scan.inputDirectories.has(directory)) {
      changedPaths?.add(file);
      schedule();
    } else if (name.endsWith('.rs')) {
      scheduleFullRefresh();
    } else if (discoverUnknown(directory, event)) {
      // Failed Cargo invocations can omit include_str!, include_bytes! and build-script inputs.
      // Rediscover on a plausible repair; an unchanged successful entry still has a complete trace.
      schedule();
    }
  }

  function invalidateExpandedDirectories(next: RustRouteScan): boolean {
    const recoveryExpanded = [...next.recoveryDirectories].some(
      (dir) => !scan.recoveryDirectories.has(dir),
    );
    const addedInputs = [...next.inputDirectories].filter((dir) => !scan.inputDirectories.has(dir));
    for (const dir of addedInputs) changedPaths?.add(dir);
    hasFailedRoutes = false;
    for (const [source, entry] of next.entries) {
      if (!entry.failed) continue;
      hasFailedRoutes = true;
      if (recoveryExpanded) changedPaths?.add(source);
    }
    return recoveryExpanded || addedInputs.length > 0;
  }

  function attach(directory: string): boolean {
    const identity = directoryIdentity(directory);
    const previous = watchers.get(directory);
    if (previous !== undefined) {
      if (identity === previous.identity) return true;
      previous.watcher.close();
      watchers.delete(directory);
    }
    if (identity === undefined || suspended.has(directory)) return false;
    let watcher: FSWatcher;
    try {
      watcher = watch(directory, { persistent: false }, (event, name) => {
        // fs.watch can keep following a moved inode even after a new directory takes its place.
        if (event === 'rename' && directoryIdentity(directory) !== identity) {
          scheduleFullRefresh();
          return;
        }
        changed(directory, event, name);
      });
    } catch (error) {
      if (!watchPathUnavailable(error))
        console.error(`@stayingupwind/adapter: cannot watch ${directory}:`, error);
      return false;
    }
    watchers.set(directory, { watcher, identity });
    // Re-read inputs once when the old watch followed a different inode or this path moved
    // between stat() and watch(). Its replacement could have been edited during compilation.
    if (previous !== undefined || directoryIdentity(directory) !== identity) scheduleFullRefresh();
    watcher.on('error', (error) => {
      if (watchers.get(directory)?.watcher !== watcher) return;
      console.error(
        `@stayingupwind/adapter: Rust route watcher for ${directory}: ${error.message}`,
      );
      watchers.delete(directory);
      watcher.close();
      suspended.add(directory);
      scheduleFullRefresh();
    });
    return true;
  }

  function watchClosest(directory: string, attached: Set<string>, missing: Set<string>): void {
    let candidate = directory;
    while (!attached.has(candidate)) {
      if (!missing.has(candidate) && attach(candidate)) {
        // Its inputs could have changed during Cargo's build before this watch was restored.
        if (missingBranches.has(candidate)) scheduleFullRefresh();
        attached.add(candidate);
        return;
      }
      // The path may have vanished between a successful compile and watch registration.
      if (!missingBranches.has(candidate)) scheduleFullRefresh();
      missing.add(candidate);
      const parent = path.dirname(candidate);
      if (parent === candidate) return;
      candidate = parent;
    }
  }

  function updateWatchers(next: RustRouteScan): void {
    const expanded = invalidateExpandedDirectories(next);
    scan = next;
    wantedDirectories = new Set([
      ...next.directories,
      ...next.recoveryDirectories,
      ...next.inputDirectories,
    ]);
    for (const input of next.inputs) {
      if (!generatedTree(input, next)) wantedDirectories.add(path.dirname(input));
    }
    const attached = new Set<string>();
    const missing = new Set<string>();
    for (const directory of wantedDirectories) watchClosest(directory, attached, missing);
    for (const [directory, { watcher }] of watchers) {
      if (!attached.has(directory)) {
        watchers.delete(directory);
        watcher.close();
      }
    }
    for (const dir of suspended) if (!missing.has(dir)) suspended.delete(dir);
    missingBranches = missing;
    // A missing source may have appeared while Cargo was failing and before the new directory
    // acquired its own watcher. Check the failed routes once more to close that gap.
    if (expanded) schedule();
  }

  async function refresh(): Promise<void> {
    timer = undefined;
    pending = false;
    const batch = { previous: scan, changedPaths };
    changedPaths = new Set();
    try {
      const next = await prepareRustRoutes(projectDir, extensions, true, { refresh: batch });
      if (!closed) updateWatchers(next);
    } catch (error) {
      // A conflict or filesystem error may have interrupted this batch before all consumers ran.
      // Keep the next edit conservative without retrying a persistent error in a loop.
      changedPaths = undefined;
      console.error('@stayingupwind/adapter: cannot refresh Rust routes:', error);
    } finally {
      refreshTask = undefined;
      schedulePending();
    }
  }

  function scheduleFullRefresh(): void {
    changedPaths = undefined;
    schedule();
  }

  function schedulePending(): void {
    if (pending) schedule();
  }

  function schedule(): void {
    if (closed) return;
    pending = true;
    if (refreshTask !== undefined) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      refreshTask = refresh();
    }, DEBOUNCE_MS);
    timer.unref();
  }

  function close(): void {
    closed = true;
    clearTimeout(timer);
    for (const { watcher } of watchers.values()) watcher.close();
    if (sessions.get(projectDir) === close) sessions.delete(projectDir);
  }

  try {
    updateWatchers(initial);
  } catch (error) {
    close();
    throw error;
  }
  sessions.set(projectDir, close);
  return close;
}

/** In dev the first route can appear after startup. In a production build only a project with a
 * Rust route needs the extension; every other project's normal pageExtensions are unchanged. */
export async function configureRustRoutes(
  config: { pageExtensions?: string[]; distDir?: string },
  phase: string,
  projectDir: string,
): Promise<void> {
  const development = phase === 'phase-development-server';
  if (!development && phase !== 'phase-production-build') return;
  const extensions = config.pageExtensions ?? ['tsx', 'ts', 'jsx', 'js'];
  const scan = await prepareRustRoutes(projectDir, extensions, development, {
    distDir: config.distDir,
  });
  if (scan.sourcePages.length === 0 && (!development || scan.directories.size === 0)) return;
  if (!extensions.includes(RUST_ROUTE_EXTENSION)) {
    config.pageExtensions = [...extensions, RUST_ROUTE_EXTENSION];
  }
  if (development) watchRustRoutes(projectDir, extensions, scan);
}
