/**
 * From what size on Rolldown's allocator (mimalloc) gives memory that was freed back to the system at
 * once. What is smaller it keeps for four seconds, in case it is needed again, and unless it is told
 * otherwise that is all under 32 MiB.
 */
const IMMEDIATE_SIZE = 'MIMALLOC_ARENA_PURGE_IMMEDIATE_SIZE';

/**
 * What `load` loads, with the Rolldown in it told to give back at once the large pieces of the memory
 * it is done with.
 *
 * A build has Rolldown make several bundles within those four seconds, of syntax trees that are done
 * with once each is written. While the allocator held on to them, a first build could hold twice what
 * any of its bundles needed. From 2 MiB on, giving them back takes no time that could be measured. The
 * smaller pieces are left to it: they are little in all, and so many that each costs more than it is
 * worth.
 *
 * The allocator reads this once, as it is loaded, so nothing else is told. Turbopack has the same one
 * in the same process, and is still busy with what it would give back: a first build of 42 MiB of
 * server code took 6% more CPU time. A project that has set the variable itself has set it for both.
 */
export function givingMemoryBack<T>(load: () => T): T {
  if (process.env[IMMEDIATE_SIZE] !== undefined) return load();
  process.env[IMMEDIATE_SIZE] = '2MiB';
  try {
    return load();
  } finally {
    Reflect.deleteProperty(process.env, IMMEDIATE_SIZE);
  }
}
