/**
 * How many milliseconds Rolldown's allocator (mimalloc) waits before it gives memory that was freed
 * back to the system. It waits a second unless told otherwise, and four for the large pieces that
 * hold syntax trees.
 */
const PURGE_DELAY = 'MIMALLOC_PURGE_DELAY';

/**
 * What `load` loads, with the Rolldown in it told to give memory back as soon as it is freed.
 *
 * A build has Rolldown make several bundles within that second or two, of syntax trees that are done
 * with once each is written. While the allocator held on to them, a first build could hold twice what
 * any of its bundles needed.
 *
 * The allocator reads this once, as it is loaded, so nothing else is told. Turbopack has the same one
 * in the same process, and frees so much in small pieces that giving each back at once would cost it a
 * fifth more CPU time. A project that has set the variable itself has set it for both.
 */
export function givingMemoryBack<T>(load: () => T): T {
  if (process.env[PURGE_DELAY] !== undefined) return load();
  process.env[PURGE_DELAY] = '0';
  try {
    return load();
  } finally {
    delete process.env[PURGE_DELAY];
  }
}
