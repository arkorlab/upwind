/**
 * The authority's tables: one SQLite database per scope, inside its Durable Object.
 *
 * What is mutable state (an entry's current generation, a tag's last invalidation, a lease) lives
 * beside what is immutable once written (a generation, an invalidation record, an attempt's
 * outcome); the two are joined by ids, never copied into one another. Every change is committed
 * at one scope-wide `revision`, and what must happen after the commit — the delivery record in KV,
 * and whatever a host's history owes — is queued in these same tables (`entries.record_revision`
 * against `kv_revision`, and the history's own) so that a failure past the commit is retried from
 * what the commit left, not lost.
 */

/** Applied in order (`applySchema`); each statement is idempotent. */
const STATEMENTS: readonly string[] = [
  // A confirmed copy may be retained by any number of data centers. Its exact revision
  // stays owed to the host until delivery succeeds or every granted copy has expired.
  `CREATE TABLE IF NOT EXISTS record_copy_interests (
    entry_id TEXT NOT NULL, revision INTEGER NOT NULL, expires_at INTEGER NOT NULL,
    obsolete INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(entry_id, revision)
  )`,
  `CREATE INDEX IF NOT EXISTS record_copy_obsolete ON record_copy_interests(obsolete, entry_id, revision)`,
  `CREATE INDEX IF NOT EXISTS record_copy_expiry ON record_copy_interests(expires_at)`,
  `CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS scope (
    scope_id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    environment_id TEXT NOT NULL,
    deployment_id TEXT NOT NULL,
    key_schema_version INTEGER NOT NULL,
    build_id TEXT NOT NULL,
    pack_schema_version INTEGER NOT NULL DEFAULT 1,
    repair_namespace TEXT,
    status TEXT NOT NULL,
    seeded_at INTEGER NOT NULL,
    retired_at INTEGER,
    revision INTEGER NOT NULL,
    entry_count INTEGER NOT NULL,
    body_bytes INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS entries (
    entry_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    route TEXT,
    pathname TEXT,
    cache_key_digest TEXT NOT NULL,
    group_instance_id TEXT,
    key_descriptor TEXT NOT NULL,
    handler TEXT,
    created_at INTEGER NOT NULL,
    created_revision INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    record_revision INTEGER NOT NULL,
    kv_revision INTEGER NOT NULL,
    current_generation_id TEXT,
    publication TEXT NOT NULL,
    regeneration TEXT NOT NULL,
    regeneration_attempt_id TEXT,
    failed_count INTEGER NOT NULL,
    next_retry_at INTEGER,
    tombstone_revision INTEGER,
    committed_at INTEGER,
    updated_at INTEGER NOT NULL,
    fencing_max INTEGER NOT NULL,
    seq_max INTEGER NOT NULL,
    expires_at INTEGER,
    held_bytes INTEGER,
    seeded INTEGER
  )`,
  // The entries no generation is current of, by when they last moved: the renders under way, those
  // that came to nothing, and the values on their way out. What lets go of them reads these few and
  // not every entry of the scope.
  `CREATE INDEX IF NOT EXISTS entries_without_value
    ON entries (updated_at) WHERE current_generation_id IS NULL`,
  // The entries whose delivery record is behind, in the two orders settle reads them in: a
  // change's own, by the revision it committed at, and the backlog, least recently written first.
  `DROP INDEX IF EXISTS entries_kv_pending`,
  `CREATE INDEX IF NOT EXISTS entries_kv_pending_order
    ON entries (record_revision, entry_id) WHERE kv_revision < record_revision`,
  `CREATE INDEX IF NOT EXISTS entries_kv_backlog
    ON entries (kv_revision, entry_id) WHERE kv_revision < record_revision`,
  `CREATE TABLE IF NOT EXISTS generations (
    generation_id TEXT PRIMARY KEY,
    entry_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    source TEXT NOT NULL,
    attempt_id TEXT,
    cache_timestamp INTEGER,
    produced_at INTEGER,
    policy TEXT NOT NULL,
    status INTEGER NOT NULL,
    headers TEXT NOT NULL,
    tags TEXT NOT NULL,
    dependency_coverage TEXT NOT NULL,
    dependency_revision INTEGER NOT NULL,
    publication TEXT NOT NULL,
    published_revision INTEGER,
    superseded_revision INTEGER,
    condemned TEXT,
    storage TEXT NOT NULL,
    pruned_at INTEGER,
    body_bytes INTEGER NOT NULL,
    producer TEXT,
    outputs TEXT NOT NULL,
    committed_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS generations_by_entry ON generations (entry_id, seq)`,
  // The pruned by when they were pruned: what retention ages out of a scope's history
  // (`deletePrunedBefore`), which keeps a pruned generation's metadata for as long as the history
  // is kept, and may hold millions of them.
  `CREATE INDEX IF NOT EXISTS generations_pruned ON generations (pruned_at) WHERE storage = 'pruned'`,
  // The former generations whose bytes are present, in the order retention lets them go: oldest
  // first, a batch at a time, each batch taking up where the last left off as the pruned leave it.
  `CREATE INDEX IF NOT EXISTS generations_formers
    ON generations (committed_at, generation_id) WHERE storage = 'present' AND publication <> 'published'`,
  // The latest write of each writer an entry has had (`data.ts`): a writer's write that arrives
  // after one it handed over later is not published. Kept for an hour (`WRITER_MARK_WINDOW_MS`),
  // and swept by retention past that — not with the entry, whose id a write recreates.
  `CREATE TABLE IF NOT EXISTS writer_marks (
    entry_id TEXT NOT NULL,
    writer TEXT NOT NULL,
    seq INTEGER NOT NULL,
    generation_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    marked_at INTEGER NOT NULL,
    PRIMARY KEY (entry_id, writer)
  )`,
  `CREATE INDEX IF NOT EXISTS writer_marks_by_age ON writer_marks (marked_at)`,
  `CREATE TABLE IF NOT EXISTS tags (
    tag_id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    value TEXT NOT NULL,
    revision INTEGER NOT NULL,
    stale_at INTEGER,
    hard_expire_at INTEGER,
    meaning TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS tags_by_revision ON tags (revision)`,
  `CREATE TABLE IF NOT EXISTS entry_tags (
    tag_id TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    PRIMARY KEY (tag_id, entry_id)
  )`,
  `CREATE INDEX IF NOT EXISTS entry_tags_by_entry ON entry_tags (entry_id)`,
  // Resource changes and their warm jobs survive a lost response — to whatever dispatches the jobs,
  // or from the Function it asks. They are private authority state, independent of any history a
  // host keeps and of entry regeneration.
  `CREATE TABLE IF NOT EXISTS resource_heads (
    resource_id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    tag TEXT NOT NULL,
    tag_revision INTEGER NOT NULL,
    applied_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS resource_warm_jobs (
    job_id TEXT PRIMARY KEY,
    resource_id TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    required_revision INTEGER NOT NULL,
    status TEXT NOT NULL,
    attempt_count INTEGER NOT NULL,
    retry_at INTEGER NOT NULL,
    lease_token TEXT,
    lease_expires_at INTEGER,
    detail TEXT,
    updated_at INTEGER NOT NULL,
    UNIQUE (resource_id, entry_id)
  )`,
  `CREATE INDEX IF NOT EXISTS resource_warm_jobs_due
    ON resource_warm_jobs (retry_at, job_id) WHERE status = 'pending'`,
  `CREATE INDEX IF NOT EXISTS resource_warm_jobs_leases
    ON resource_warm_jobs (lease_expires_at, job_id) WHERE status = 'leased'`,
  `CREATE TABLE IF NOT EXISTS dependencies (
    owner_generation_id TEXT NOT NULL,
    target_kind TEXT NOT NULL,
    target_id TEXT NOT NULL,
    observed_revision INTEGER,
    evidence TEXT NOT NULL,
    usage TEXT NOT NULL,
    PRIMARY KEY (owner_generation_id, target_kind, target_id)
  )`,
  `CREATE TABLE IF NOT EXISTS invalidations (
    invalidation_id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL,
    target_kind TEXT NOT NULL,
    target_id TEXT NOT NULL,
    target_value TEXT,
    stale_at INTEGER NOT NULL,
    hard_expire_at INTEGER,
    meaning TEXT NOT NULL,
    expire_seconds INTEGER,
    cause TEXT NOT NULL,
    recorded_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS invalidations_by_target
    ON invalidations (target_kind, target_id, revision)`,
  // By when each took effect: what a data write made before some of them asks (`dataCondemnation`).
  `CREATE INDEX IF NOT EXISTS invalidations_by_target_stale
    ON invalidations (target_kind, target_id, stale_at)`,
  // And across every target: what an edge is told moved recently (`recentDelta`), down the
  // revisions past the one it names, and through when each took effect where its window is quiet.
  // A scope keeps the invalidations of its history window as they are, and retention folds each
  // tag's older ones into one row of the tag (`folded_invalidations`, below).
  `CREATE INDEX IF NOT EXISTS invalidations_by_stale_at ON invalidations (stale_at)`,
  `CREATE INDEX IF NOT EXISTS invalidations_by_revision ON invalidations (revision)`,
  // What each tag's invalidations from before the history window come to, one row a tag
  // (`folded-invalidations.ts`): made by the statement every object runs as it starts, so a scope
  // made before it gains it as it is, and only retention's fold writes it (`invalidation-fold.ts`).
  `CREATE TABLE IF NOT EXISTS folded_invalidations (
    tag_id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL,
    meaning TEXT NOT NULL,
    latest_immediate_revision INTEGER,
    earliest_stale_at INTEGER NOT NULL,
    latest_stale_at INTEGER NOT NULL,
    earliest_hard_expire_at INTEGER,
    folded INTEGER NOT NULL
  )`,
  // By when the latest of each took effect: what an edge whose window reaches back past the history
  // window asks of them (`recentFolds`), read as far as that window and no further.
  `CREATE INDEX IF NOT EXISTS folded_invalidations_by_stale_at
    ON folded_invalidations (latest_stale_at)`,
  `CREATE TABLE IF NOT EXISTS attempts (
    attempt_id TEXT PRIMARY KEY,
    entry_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL,
    fencing_token INTEGER NOT NULL,
    dependency_revision INTEGER NOT NULL,
    lease_expires_at INTEGER NOT NULL,
    started_at INTEGER NOT NULL,
    finished_at INTEGER,
    generation_id TEXT,
    error TEXT,
    producer TEXT,
    observation TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS attempts_by_entry ON attempts (entry_id, started_at)`,
  `CREATE INDEX IF NOT EXISTS attempts_leased
    ON attempts (lease_expires_at) WHERE status IN ('leased', 'uploading')`,
  // By when each ended: what retention ages out of a scope's history (`ageOutHistory`), which keeps
  // the attempts that ended for as long as the history is kept, and may hold millions of them.
  `CREATE INDEX IF NOT EXISTS attempts_by_finished_at ON attempts (finished_at)`,
  `CREATE TABLE IF NOT EXISTS attempt_artifacts (
    attempt_id TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    role TEXT NOT NULL,
    byte_length INTEGER NOT NULL,
    content_type TEXT NOT NULL,
    encoding TEXT NOT NULL,
    storage_ref TEXT NOT NULL,
    uploaded_at INTEGER NOT NULL,
    PRIMARY KEY (attempt_id, sha256, role)
  )`,
  `CREATE TABLE IF NOT EXISTS artifacts (
    artifact_id TEXT PRIMARY KEY,
    sha256 TEXT NOT NULL UNIQUE,
    storage_ref TEXT NOT NULL,
    byte_length INTEGER NOT NULL,
    owned INTEGER NOT NULL,
    refs INTEGER NOT NULL,
    referenced_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS attempt_artifacts_by_storage_ref
    ON attempt_artifacts (storage_ref)`,
  // By when each was uploaded: what retention lets go of once its attempt is over
  // (`dropOrphanedUploads`), read among the old uploads alone, not the many an hour of renders
  // leaves behind.
  `CREATE INDEX IF NOT EXISTS attempt_artifacts_by_age ON attempt_artifacts (uploaded_at)`,
  `CREATE INDEX IF NOT EXISTS artifacts_by_storage_ref ON artifacts (storage_ref)`,
  // The first renders started in each minute, and the regenerations: each has a ceiling of its own
  // (`takeAttemptSlot`), and the second table is one an older version's scope gains as it starts.
  `CREATE TABLE IF NOT EXISTS quota_windows (
    window_start INTEGER PRIMARY KEY,
    attempts INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS regeneration_windows (
    window_start INTEGER PRIMARY KEY,
    attempts INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS pending_deletions (
    storage_ref TEXT PRIMARY KEY,
    queued_at INTEGER NOT NULL
  )`,
  // Oldest first, a page at a time (`pendingDeletions`): deletes storage keeps refusing pile up here,
  // and each run reads only the page it asks again for.
  `CREATE INDEX IF NOT EXISTS pending_deletions_by_age ON pending_deletions (queued_at, storage_ref)`,
];

/**
 * Columns `entries` has gained since scopes were first made with it: when its current generation is
 * past its `expire` (unix ms, none where it never is), the bytes that generation's outputs name, and
 * whether the build has a generation of the entry. SQLite adds a column without rewriting a row, so
 * a scope an older version made gains them as its object starts. An entry of such a scope holds
 * `NULL` in the first two until it is written again, and in the last until a seed names it.
 */
const ADDED_ENTRY_COLUMNS = ['expires_at', 'held_bytes', 'seeded'];

/**
 * What a full scope reads to choose what it lets go of (`room.ts`): the entries the runtime made,
 * by when each was written, with the bytes each holds beside it, and by when each expires. A
 * build's entries name the prerender group they are of, or say that they were seeded, and are in
 * neither. After the columns they are on, which an older version's table has not yet.
 */
const ROOM_INDEXES: readonly string[] = [
  `CREATE INDEX IF NOT EXISTS entries_made_by_age ON entries (kind, committed_at, held_bytes)
    WHERE publication = 'published' AND group_instance_id IS NULL AND seeded IS NOT 1`,
  `CREATE INDEX IF NOT EXISTS entries_made_by_expiry ON entries (expires_at)
    WHERE publication = 'published' AND group_instance_id IS NULL AND seeded IS NOT 1
      AND expires_at IS NOT NULL`,
];

/**
 * Whether the object holds a scope's tables: none until it is seeded, and none once retention has
 * erased it. Reading the catalogue writes nothing.
 */
export function holdsScopeTables(sql: SqlStorage): boolean {
  return (
    sql.exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'scope'`).toArray()
      .length > 0
  );
}

/**
 * Create the scope's tables, or bring those an older version created up to date, and then the
 * tables a host's history keeps beside them (`ScopeHistory.schema`).
 */
export function applySchema(sql: SqlStorage, history: readonly string[]): void {
  for (const statement of STATEMENTS) {
    sql.exec(statement);
  }
  const held = new Set(
    [...sql.exec<{ name: string }>('PRAGMA table_info(entries)')].map((column) => column.name),
  );
  for (const column of ADDED_ENTRY_COLUMNS) {
    if (!held.has(column)) sql.exec(`ALTER TABLE entries ADD COLUMN ${column} INTEGER`);
  }
  for (const statement of ROOM_INDEXES) {
    sql.exec(statement);
  }
  for (const statement of history) {
    sql.exec(statement);
  }
}
