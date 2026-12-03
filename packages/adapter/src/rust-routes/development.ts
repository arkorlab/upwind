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
  let timer: ReturnType<typeof setTimeout> | undefined;
  let refreshTask: Promise<void> | undefined;
  let pending = false;
  let closed = false;

  function changed(directory: string, event: string, name: string | null): void {
    if (name !== null) {
      if (name === RUST_ROUTE_ENTRY || name.startsWith('.upwind-')) return;
      const file = path.join(directory, name);
      const rustInput =
        scan.inputs.has(file) ||
        name.endsWith('.rs') ||
        name === 'Cargo.toml' ||
        name === 'Cargo.lock';
      // A renamed directory can bring an entire pre-existing route tree with it. Most edits are
      // ordinary content changes and don't require a Rust build.
      if (!rustInput && (event !== 'rename' || !scan.directories.has(directory))) return;
    }
    schedule();
  }

  function updateWatchers(next: RustRouteScan): void {
    // Cargo cannot produce fresh dependency information after a compilation error. Continue
    // observing the previous inputs so fixing an out-of-tree crate restores the handler.
    if (next.compileFailed) for (const input of scan.inputs) next.inputs.add(input);
    scan = next;
    const directories = new Set(next.directories);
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
        schedule();
      });
      watchers.set(directory, watcher);
    }
  }

  async function refresh(): Promise<void> {
    timer = undefined;
    pending = false;
    try {
      const next = await prepareRustRoutes(projectDir, extensions, true);
      if (!closed) updateWatchers(next);
    } catch (error) {
      console.error('@stayingupwind/adapter: cannot refresh Rust routes:', error);
    } finally {
      refreshTask = undefined;
      schedulePending();
    }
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
