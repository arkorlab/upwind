import { type FSWatcher, watch } from 'node:fs';
import path from 'node:path';

import { isUnder } from '../fs.ts';
import {
  prepareRustRoutes,
  RUST_ROUTE_ENTRY,
  RUST_ROUTE_EXTENSION,
  RUST_ROUTES_DIR,
  type RustRouteScan,
} from './entries.ts';

const DEBOUNCE_MS = 50;
const sessions = new Map<string, () => void>();

/** Next watches the generated JS. Rust sources and Cargo's other inputs can be outside that
 * module graph; watch their directories so an editor replacing a file atomically is observed. */
export function watchRustRoutes(
  projectDir: string,
  extensions: readonly string[],
  initial: RustRouteScan,
): () => void {
  sessions.get(projectDir)?.();
  const watchers = new Map<string, FSWatcher>();
  const cache = path.join(projectDir, RUST_ROUTES_DIR);
  let scan = initial;
  let hasFailedRoutes = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let refreshTask: Promise<void> | undefined;
  let pending = false;
  let changedPaths: Set<string> | undefined = new Set();
  let closed = false;

  function changed(directory: string, event: string, name: string | null): void {
    if (name === null) {
      changedPaths = undefined;
    } else {
      if (name === RUST_ROUTE_ENTRY || name.startsWith('.upwind-')) return;
      const file = path.join(directory, name);
      if (
        name === 'Cargo.toml' ||
        name === 'Cargo.lock' ||
        (event === 'rename' && scan.directories.has(file))
      ) {
        changedPaths = undefined;
      } else if (scan.inputs.has(file)) {
        changedPaths?.add(file);
      } else if (
        name.endsWith('.rs') ||
        (hasFailedRoutes && event === 'rename' && !scan.directories.has(directory))
      ) {
        // In a failed external crate this can be the directory containing a missing Rust module.
        changedPaths = undefined;
      } else if (event !== 'rename' || !scan.directories.has(directory)) {
        return;
      }
      // Other app renames still trigger discovery (possibly a new directory or a JS collision).
    }
    schedule();
  }

  function updateWatchers(next: RustRouteScan): void {
    const recoveryExpanded = [...next.recoveryDirectories].some(
      (dir) => !scan.recoveryDirectories.has(dir),
    );
    scan = next;
    hasFailedRoutes = false;
    for (const [source, entry] of next.entries) {
      if (!entry.failed) continue;
      hasFailedRoutes = true;
      if (recoveryExpanded) changedPaths?.add(source);
    }
    const directories = new Set([...next.directories, ...next.recoveryDirectories]);
    for (const input of next.inputs) {
      if (!isUnder(cache, input)) directories.add(path.dirname(input));
    }
    for (const [directory, watcher] of watchers) {
      if (!directories.has(directory)) {
        watcher.close();
        watchers.delete(directory);
      }
    }
    for (const directory of directories) {
      if (watchers.has(directory)) continue;
      const watcher = watch(directory, { persistent: false }, (event, name) => {
        changed(directory, event, name);
      });
      watcher.on('error', (error) => {
        console.error(
          `@stayingupwind/adapter: Rust route watcher for ${directory}: ${error.message}`,
        );
        watchers.delete(directory);
        watcher.close();
        scheduleFullRefresh();
      });
      watchers.set(directory, watcher);
    }
    // A missing source may have appeared while Cargo was failing and before the new directory
    // acquired its own watcher. Check the failed routes once more to close that gap.
    if (recoveryExpanded) schedule();
  }

  async function refresh(): Promise<void> {
    timer = undefined;
    pending = false;
    const batch = { previous: scan, changedPaths };
    changedPaths = new Set();
    try {
      const next = await prepareRustRoutes(projectDir, extensions, true, batch);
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
    for (const watcher of watchers.values()) watcher.close();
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
  config: { pageExtensions?: string[] },
  phase: string,
  projectDir: string,
): Promise<void> {
  const development = phase === 'phase-development-server';
  if (!development && phase !== 'phase-production-build') return;
  const extensions = config.pageExtensions ?? ['tsx', 'ts', 'jsx', 'js'];
  const scan = await prepareRustRoutes(projectDir, extensions, development);
  if (scan.sourcePages.length === 0 && (!development || scan.directories.size === 0)) return;
  if (!extensions.includes(RUST_ROUTE_EXTENSION)) {
    config.pageExtensions = [...extensions, RUST_ROUTE_EXTENSION];
  }
  if (development) watchRustRoutes(projectDir, extensions, scan);
}
