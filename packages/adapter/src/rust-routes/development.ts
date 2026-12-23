import { type FSWatcher, watch } from 'node:fs';
import path from 'node:path';

import { isUnder } from '../fs.ts';
import {
  prepareRustRoutes,
  RUST_ROUTE_ENTRY,
  RUST_ROUTE_EXTENSION,
  type RustRouteScan,
} from './entries.ts';
import {
  appDeclaration,
  appWatchDirectories,
  changedRouteConsumers,
  conventionalBuildDirectory,
  directoryIdentity,
  discoverableAppDirectory,
  existingDirectory,
  generatedEntryStagingFile,
  generatedTree,
  hasFailedRustRoute,
  hasRegularFile,
  inputStamp,
  repairParents,
  requiresInputCheck,
  routeMembershipChanged,
  rustWatchDirectories,
  sourceInput,
  trackedInputConfirmations,
  watchPathUnavailable,
} from './watch-paths.ts';

const DEBOUNCE_MS = 50;
const CARGO_MANIFEST = 'Cargo.toml';
const CARGO_LOCK = 'Cargo.lock';
const FIRST_WATCH_RETRY_MS = 200;
const WATCH_RETRY_FACTOR = 4;
const MAX_WATCH_RETRIES = 3;
const MAX_SPECULATIVE_PROBES = 3;
const MAX_SOURCE_RETRIES = 16;
const REFRESH_PRIORITY = { tree: 0, probe: 1, input: 2, source: 3 } as const;
const sessions = new Map<string, () => void>();

/** Next watches the generated JS. Rust sources and Cargo's other inputs can be outside that
 * module graph; watch their directories so an editor replacing a file atomically is observed. */
export function watchRustRoutes(
  projectDir: string,
  extensions: readonly string[],
  initial: RustRouteScan,
): () => Promise<void> {
  sessions.get(projectDir)?.();
  const watchers = new Map<string, { watcher: FSWatcher; identity: string }>();
  const suspended = new Set<string>();
  const retryAttempts = new Map<string, number>();
  const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let failedInputParents = new Set<string>();
  const unregisteredDirectories = new Set<string>();
  let wantedDirectories = new Set<string>();
  let missingBranches = new Set<string>();
  let scan = initial;
  let hasFailedRoutes = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let refreshTask: Promise<void> | undefined;
  type RefreshReason = keyof typeof REFRESH_PRIORITY;
  type FileReason = Exclude<RefreshReason, 'tree'>;
  let pending: RefreshReason | undefined;
  let pendingTree = false;
  const observedSources = new Map<string, boolean>();
  const appCandidates = new Set(
    ['app', 'src', 'src/app'].map((name) => path.join(projectDir, name)),
  );
  const eventsDuringBuild = new Map<string, boolean>();
  const probedPaths = new Map<string, 'present' | 'removed' | 'restored'>();
  let probing = false;
  let remainingProbes = MAX_SPECULATIVE_PROBES;
  let sourceRetries: number | undefined = 0;
  let confirmInput = trackedInputConfirmations(initial.inputs, MAX_SPECULATIVE_PROBES);
  let idleDirectoryMoves = new Set<string>();
  const probeEvents = new Map<string, string | undefined>();
  let changedPaths = new Set<string>();
  let invalidateAll = false;
  let closed = false;

  function discoverUnknown(directory: string, event: string, name: string): boolean {
    const app = scan.directories.has(directory);
    return (
      (app &&
        (event === 'rename' ||
          name.endsWith('.rs') ||
          name === CARGO_MANIFEST ||
          name === CARGO_LOCK)) ||
      (hasFailedRoutes &&
        (app || scan.recoveryDirectories.has(directory) || failedInputParents.has(directory)))
    );
  }

  function ignoreEvent(directory: string, file: string, name: string): boolean {
    if (scan.generatedDirectories.includes(file)) return true;
    if (name === RUST_ROUTE_ENTRY && scan.directories.has(directory)) return true;
    if (scan.inputs.has(file)) return false;
    if (generatedEntryStagingFile(name) && scan.entries.has(path.join(directory, 'route.rs')))
      return true;
    // Ordinary files can share any of Cargo's conventional output directory names. A removed file
    // may also have been atomically replaced by an editor; invalidate when its type is unknown.
    return (
      conventionalBuildDirectory(name) &&
      !(name === 'target' && scan.directories.has(directory)) &&
      existingDirectory(file)
    );
  }

  function appDirectoryChanged(directory: string, file: string): boolean {
    if (!scan.directories.has(directory) || !discoverableAppDirectory(file, scan.distDir))
      return false;
    if (existingDirectory(file)) {
      // A conflict may prevent the next scan from registering this segment. Its removal or
      // replacement must still be observed, even if the name also matches an adapter output.
      if (!scan.directories.has(file)) unregisteredDirectories.add(file);
      return true;
    }
    return unregisteredDirectories.delete(file) || scan.directories.has(file);
  }

  function beginEdit(): void {
    remainingProbes = MAX_SPECULATIVE_PROBES;
    sourceRetries = 0;
    confirmInput = trackedInputConfirmations(scan.inputs, MAX_SPECULATIVE_PROBES);
    probedPaths.clear();
    probeEvents.clear();
  }

  function acceptEvent(file: string, full: boolean, tracked: boolean): boolean {
    if (refreshTask !== undefined) {
      // Save the event until Cargo completes. An atomic output's temporary file may already be
      // gone, while a newly supplied missing input will survive and needs its own check.
      eventsDuringBuild.set(file, full || eventsDuringBuild.get(file) === true);
      return false;
    }
    // fs.watch may deliver a duplicate after the build completes. A later edit to the same file
    // has a new stamp and is admitted even if no other input was touched.
    return (
      (tracked && !hasFailedRoutes) ||
      !probeEvents.has(file) ||
      probeEvents.get(file) !== inputStamp(file)
    );
  }

  function queueFile(file: string, full: boolean, reason: FileReason): void {
    if (reason === 'probe' && remainingProbes === 0) return;
    if (full) invalidateAll = true;
    changedPaths.add(file);
    schedule(reason);
  }

  function needsProbe(file: string, stamp: string | undefined): boolean {
    const previous = probedPaths.get(file);
    if (stamp === undefined) {
      // A removal in an ordinary build can itself be the repair (e.g. deleting a stale flag).
      // In follow-ups, only a previously stable path is eligible, not fresh ephemeral names.
      if (previous !== 'present') return !probing;
      probedPaths.set(file, 'removed');
    } else {
      if (previous === 'present' || previous === 'restored') return false;
      probedPaths.set(file, previous === 'removed' ? 'restored' : 'present');
    }
    return true;
  }

  // A previously declared file may be the user's actual repair, even on the last automatic
  // attempt. Only inputs known before the original edit can get extra confirmations.
  function trackedReason(file: string, stamp: string | undefined): FileReason {
    if (!hasFailedRoutes) return 'input';
    // Cargo identifies manifests and local target sources separately from arbitrary data in
    // rerun-if-changed. Keep a genuine save of one of those sources responsive during any build.
    const stampChanged = !probeEvents.has(file) || probeEvents.get(file) !== stamp;
    if (stampChanged && sourceInput(file, scan)) return 'source';
    return stampChanged && confirmInput(file, remainingProbes, probing) ? 'input' : 'probe';
  }

  function recordEvent(file: string, full: boolean, tracked: boolean): void {
    if (!acceptEvent(file, full, tracked)) return;
    if (pending === undefined || (tracked && pending === 'tree')) {
      beginEdit();
      queueFile(file, full, 'input');
    } else {
      queueFile(file, full, tracked ? trackedReason(file, inputStamp(file)) : 'probe');
    }
  }

  function changedFile(directory: string, file: string, event: string, name: string): void {
    if (ignoreEvent(directory, file, name)) return;
    const tracked = scan.inputs.has(file) || scan.inputDirectories.has(directory);
    if (!tracked && !discoverUnknown(directory, event, name)) return;
    const declaration = appDeclaration(scan, directory, name, extensions);
    const full =
      name === CARGO_MANIFEST || name === CARGO_LOCK || (!tracked && name.endsWith('.rs'));
    recordEvent(file, full, tracked || declaration);
    if (declaration) schedule('tree', routeMembershipChanged(file, event, scan, observedSources));
  }

  function checkBuildEvents(): void {
    // Keep stamps for stable paths across probes, including alternating outputs. Stamps for
    // vanished temporary names only need to suppress delayed events from the most recent build.
    for (const file of probeEvents.keys())
      if (!probedPaths.has(file) && !scan.inputs.has(file)) probeEvents.delete(file);
    for (const [file, full] of eventsDuringBuild) {
      const stamp = inputStamp(file);
      if (
        scan.inputs.has(file) ||
        scan.inputDirectories.has(path.dirname(file)) ||
        sourceInput(file, scan)
      ) {
        queueFile(file, full, trackedReason(file, stamp));
      } else if (needsProbe(file, stamp)) {
        queueFile(file, full, 'probe');
      }
      probeEvents.set(file, stamp);
    }
    eventsDuringBuild.clear();
  }

  function scanAppSubtree(directory: string): void {
    if (scan.inputs.has(directory) || scan.inputDirectories.has(path.dirname(directory)))
      recordEvent(directory, false, true);
    for (const input of scan.inputs) {
      if (isUnder(directory, input)) recordEvent(input, false, true);
    }
    schedule('tree');
  }

  function recheckWatch(directory: string): void {
    if (scan.directories.has(directory)) scanAppSubtree(directory);
    else scheduleFullRefresh();
  }

  function changed(directory: string, event: string, name: string | null): void {
    if (name === null) {
      scheduleFullRefresh();
      return;
    }
    const file = path.join(directory, name);
    if (event === 'rename' && scan.directories.size === 0 && appCandidates.has(file)) {
      schedule('tree');
      return;
    }
    if (missingBranches.has(file)) {
      for (const dir of suspended) resetRetry(dir);
      scheduleFullRefresh();
      return;
    }
    // A fallback ancestor is watched only for the missing path, even if a build has failed.
    if (!wantedDirectories.has(directory)) return;
    const announced = unregisteredDirectories.has(file);
    if (event === 'rename' && appDirectoryChanged(directory, file)) {
      if (!announced && hasFailedRoutes && refreshTask === undefined && pending !== 'probe')
        idleDirectoryMoves.add(file);
      scanAppSubtree(file);
      return;
    }
    changedFile(directory, file, event, name);
  }

  function invalidateExpandedDirectories(next: RustRouteScan): boolean {
    const recoveryExpanded = [...next.recoveryDirectories].some(
      (dir) => !scan.recoveryDirectories.has(dir),
    );
    const addedInputs = [...next.inputDirectories].filter((dir) => !scan.inputDirectories.has(dir));

    const previousParents = failedInputParents;
    failedInputParents = repairParents(next);
    hasFailedRoutes = hasFailedRustRoute(next);
    // A failed build can newly declare an output directory on every run. Install its watches,
    // but charge the automatic registration check to the same budget as other in-flight changes.
    for (const dir of addedInputs) queueFile(dir, false, hasFailedRoutes ? 'probe' : 'input');
    for (const dir of failedInputParents) if (!previousParents.has(dir)) return true;
    return recoveryExpanded;
  }

  function resetRetry(directory: string): void {
    clearTimeout(retryTimers.get(directory));
    retryTimers.delete(directory);
    retryAttempts.delete(directory);
    suspended.delete(directory);
  }

  function suspend(directory: string): void {
    suspended.add(directory);
    const attempt = retryAttempts.get(directory) ?? 0;
    if (
      attempt >= MAX_WATCH_RETRIES ||
      retryTimers.has(directory) ||
      directoryIdentity(directory) === undefined
    )
      return;
    retryAttempts.set(directory, attempt + 1);
    const retry = setTimeout(
      () => {
        retryTimers.delete(directory);
        if (!closed && suspended.delete(directory)) updateWatchers(scan);
      },
      FIRST_WATCH_RETRY_MS * WATCH_RETRY_FACTOR ** attempt,
    );
    retry.unref();
    retryTimers.set(directory, retry);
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
        if (closed || watchers.get(directory)?.watcher !== watcher) return;
        if (retryAttempts.has(directory)) resetRetry(directory);
        // fs.watch can keep following a moved inode even after a new directory takes its place.
        if (event === 'rename' && directoryIdentity(directory) !== identity) {
          recheckWatch(directory);
          return;
        }
        changed(directory, event, name);
      });
    } catch (error) {
      if (!watchPathUnavailable(error))
        console.error(`@stayingupwind/adapter: cannot watch ${directory}:`, error);
      suspend(directory);
      return false;
    }
    watchers.set(directory, { watcher, identity });
    // Re-read inputs once when the old watch followed a different inode or this path moved
    // between stat() and watch(). Its replacement could have been edited during compilation.
    if (previous !== undefined || directoryIdentity(directory) !== identity)
      recheckWatch(directory);
    watcher.on('error', (error) => {
      if (closed || watchers.get(directory)?.watcher !== watcher) return;
      console.error(
        `@stayingupwind/adapter: Rust route watcher for ${directory}: ${error.message}`,
      );
      watchers.delete(directory);
      watcher.close();
      suspend(directory);
      recheckWatch(directory);
    });
    return true;
  }

  function watchClosest(directory: string, attached: Set<string>, missing: Set<string>): void {
    let candidate = directory;
    while (!attached.has(candidate)) {
      if (!missing.has(candidate) && attach(candidate)) {
        // Its inputs could have changed during Cargo's build before this watch was restored.
        if (missingBranches.has(candidate)) recheckWatch(candidate);
        attached.add(candidate);
        return;
      }
      // The path may have vanished between a successful compile and watch registration.
      if (!missingBranches.has(candidate)) recheckWatch(candidate);
      missing.add(candidate);
      const parent = path.dirname(candidate);
      if (parent === candidate) return;
      candidate = parent;
    }
  }

  function bindWantedDirectories(): Set<string> {
    const attached = new Set<string>();
    const missing = new Set<string>();
    for (const directory of wantedDirectories) watchClosest(directory, attached, missing);
    for (const [directory, { watcher }] of watchers) {
      if (!attached.has(directory)) {
        watchers.delete(directory);
        watcher.close();
      }
    }
    for (const dir of suspended) if (!missing.has(dir)) resetRetry(dir);
    for (const dir of retryAttempts.keys())
      if (!attached.has(dir) && !missing.has(dir)) resetRetry(dir);
    missingBranches = missing;
    return attached;
  }

  function checkAppWatches(
    previous: ReadonlyMap<string, FSWatcher | undefined>,
    independentMoves: ReadonlySet<string> | undefined,
  ): void {
    const { inputs } = scan;
    for (const [dir, before] of previous) {
      const after = watchers.get(dir)?.watcher;
      if (after === undefined || before === after) continue;
      // The subtree may have gained a route between discovery and watch attachment.
      schedule('tree');
      if (!hasFailedRoutes || independentMoves === undefined) continue;
      // A populated subtree moved into the app emits a single rename, not a per-file event.
      // Inspect each newly covered directory after attaching its watch to close that gap.
      if (
        !hasRegularFile(dir, (name) => {
          const file = path.join(dir, name);
          return !inputs.has(file) && !ignoreEvent(dir, file, name);
        })
      )
        continue;
      for (const moved of independentMoves) if (moved === dir || isUnder(moved, dir)) beginEdit();
      schedule('probe');
    }
  }

  function checkRegisteredInputs(inputs: readonly string[], attached: ReadonlySet<string>): void {
    for (const input of inputs) {
      if (!attached.has(path.dirname(input)) || !requiresInputCheck(input, scan)) continue;
      if (hasFailedRoutes && !scan.sourceInputs.has(input))
        probeEvents.set(input, inputStamp(input));
      queueFile(input, false, hasFailedRoutes ? 'probe' : 'input');
    }
  }

  function updateWatchers(next: RustRouteScan, independentMoves?: ReadonlySet<string>): void {
    const expanded = invalidateExpandedDirectories(next);
    const appWatches = appWatchDirectories(projectDir, next);
    const previousAppWatches = new Map(
      [...appWatches].map((dir) => [dir, watchers.get(dir)?.watcher]),
    );
    // An input can be edited after Cargo reads it but before its first parent watch is installed.
    // Re-read newly covered file inputs once. Route sources have a separate publication stamp.
    const uncovered = [...next.inputs].filter((input) => {
      const parent = path.dirname(input);
      return (
        !next.inputDirectories.has(input) &&
        !generatedTree(input, next) &&
        (!scan.inputs.has(input) || !wantedDirectories.has(parent) || !watchers.has(parent))
      );
    });
    scan = next;
    observedSources.clear();
    for (const dir of unregisteredDirectories) {
      if (next.directories.has(dir) || !existingDirectory(dir)) unregisteredDirectories.delete(dir);
    }
    wantedDirectories = rustWatchDirectories(next, appWatches);
    const attached = bindWantedDirectories();
    checkAppWatches(previousAppWatches, independentMoves);
    checkRegisteredInputs(uncovered, attached);
    // A missing source may have appeared while Cargo was failing and before the new directory
    // acquired its own watcher. Check the failed routes once more to close that gap.
    if (expanded) schedule('probe');
  }

  async function refresh(healthyOnly: boolean): Promise<void> {
    probing = pending === 'probe';
    if (probing) remainingProbes -= 1;
    const independentMoves = idleDirectoryMoves;
    idleDirectoryMoves = new Set();
    const batch = {
      previous: scan,
      changedPaths: invalidateAll && !healthyOnly ? undefined : changedPaths,
      directoryScan: pending === 'tree' || healthyOnly,
      healthyOnly,
    };
    invalidateAll = false;
    pending = undefined;
    pendingTree = false;
    changedPaths = new Set();
    try {
      const next = await prepareRustRoutes(projectDir, extensions, true, { refresh: batch });
      if (!closed) updateWatchers(next, independentMoves);
      if (!hasFailedRoutes) sourceRetries = 0;
    } catch (error) {
      hasFailedRoutes = true;
      // A conflict or filesystem error may have interrupted this batch before all consumers ran.
      // Keep the next edit conservative without retrying a persistent error in a loop.
      invalidateAll = true;
      console.error('@stayingupwind/adapter: cannot refresh Rust routes:', error);
    } finally {
      if (!closed) checkBuildEvents();
      refreshTask = undefined;
      schedulePending();
    }
  }

  function scheduleFullRefresh(): void {
    const reason = refreshTask !== undefined && hasFailedRoutes ? 'probe' : 'input';
    if (reason === 'probe' && remainingProbes === 0) return;
    invalidateAll = true;
    schedule(reason);
  }

  function startRefresh(): void {
    timer = undefined;
    let healthyOnly = sourceRetries === undefined;
    if (pending === 'source') {
      if (sourceRetries === MAX_SOURCE_RETRIES || sourceRetries === undefined) {
        // A failing build can rewrite its own source at the same time that a developer edits a
        // healthy sibling. Keep the successful consumers of this batch responsive, including
        // consumers of a shared Cargo input, without invoking the failing producer again.
        const consumers = changedRouteConsumers(scan, changedPaths);
        healthyOnly = pendingTree || consumers.healthy;
        if (sourceRetries !== undefined && consumers.failed) {
          sourceRetries = undefined;
          console.warn(
            `@stayingupwind/adapter: Rust sources kept changing during failed builds in ${projectDir}. Automatic retries paused. Write build outputs to OUT_DIR, then save an input to retry.`,
          );
        }
        if (!healthyOnly) {
          pending = undefined;
          changedPaths.clear();
          invalidateAll = true;
          return;
        }
      } else {
        sourceRetries += 1;
      }
    }
    refreshTask = refresh(healthyOnly);
  }

  function schedulePending(): void {
    if (closed || pending === undefined || refreshTask !== undefined) return;
    clearTimeout(timer);
    timer = setTimeout(startRefresh, DEBOUNCE_MS);
    timer.unref();
  }

  function schedule(reason: RefreshReason, structural = reason === 'tree'): void {
    // A failing build script can leave a different real output on every invocation. Bound
    // the whole chain, including probes separated by directory-only discovery passes.
    if (reason === 'probe' && remainingProbes === 0) return;
    if (structural) pendingTree = true;
    if (pending === undefined || REFRESH_PRIORITY[reason] > REFRESH_PRIORITY[pending])
      pending = reason;
    schedulePending();
  }

  function stop(): void {
    closed = true;
    clearTimeout(timer);
    for (const retry of retryTimers.values()) clearTimeout(retry);
    for (const { watcher } of watchers.values()) watcher.close();
    if (sessions.get(projectDir) === stop) sessions.delete(projectDir);
  }

  try {
    updateWatchers(initial);
  } catch (error) {
    stop();
    throw error;
  }
  sessions.set(projectDir, stop);
  return () => {
    stop();
    return refreshTask ?? Promise.resolve();
  };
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
  if (!development && scan.sourcePages.length === 0) return;
  if (!extensions.includes(RUST_ROUTE_EXTENSION)) {
    config.pageExtensions = [...extensions, RUST_ROUTE_EXTENSION];
  }
  if (development) watchRustRoutes(projectDir, extensions, scan);
}
