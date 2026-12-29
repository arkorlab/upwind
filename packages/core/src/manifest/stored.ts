import { canonicalJson } from '../artifact/hash.ts';
import { MAX_TAGS_PER_ENTRY } from '../cache/keys.ts';
import { compareCodeUnits, encodeUtf8 } from '../util/bytes.ts';
import { compactRouteTables } from './compact-tables.ts';
import { packExactRouting, restoreExactRouting, savesExactRouting } from './exact-routing.ts';
import {
  COMPACT_TABLES_SCHEMA_VERSION,
  EXACT_ROUTING_SCHEMA_VERSION,
  type ProjectManifest,
  type StaticFileEntry,
  TABLES_SCHEMA_VERSION,
} from './schema.ts';

/**
 * A manifest as it is stored: what a route repeats of every other, said once.
 *
 * A route carries the response headers its page answers with, the conditions under which Next.js
 * would not serve its prerender, and the resources its head names. Across a build those are a few
 * values, repeated: every page under one layout answers with the same policy and preloads the
 * same stylesheet, and every member of a class carries the class's conditions. Written out on
 * each route, they were most of what a route cost — some two kilobytes each, which is what kept a
 * manifest under its limit to a few thousand pages, and what an edge parsed and held for every one.
 *
 * So the stored manifest holds each distinct value once, in `tables`, and a route names it by its
 * place there. Read, the tables go back into the routes (`fromStoredManifest`), each value one
 * object however many routes share it, and nothing that reads a manifest sees the difference.
 * A manifest with no `tables` — every one published before them — is read as it is.
 */

/** The distinct values a stored manifest's routes name by their place. */
interface Tables {
  readonly headers: unknown[];
  readonly conditions: unknown[];
  readonly preloads: unknown[];
  readonly buildTags?: unknown[];
  readonly segments?: unknown[];
}

/** One table being written: each distinct value once, in the order first met. */
class TableWriter {
  private readonly places = new Map<string, number>();
  readonly values: unknown[] = [];

  /** The place of `value`, added at the end the first time it is met. */
  placeOf(value: unknown): number {
    const key = canonicalJson(value);
    const held = this.places.get(key);
    if (held !== undefined) {
      return held;
    }
    const place = this.values.length;
    this.values.push(value);
    this.places.set(key, place);
    return place;
  }
}

/**
 * The manifest as it is stored and named: each route's repeated values put in `tables`.
 *
 * Placed in the order the stored JSON lists them in — the routes by their key as `canonicalJson`
 * sorts it, then the dynamic routes as listed — so a manifest stores the same bytes however its
 * routes were inserted, and again once it is read back: its id is a fact about what it says.
 *
 * Only a manifest of a version that names places (`TABLES_SCHEMA_VERSION` and after) is stored so.
 * One of an earlier version — read back from storage, say — is stored route by route, as it was
 * written, so that it keeps its bytes and its id, and a reader of its own version reads it.
 */
export function toStoredManifest(manifest: ProjectManifest): Readonly<Record<string, unknown>> {
  if (manifest.schemaVersion < TABLES_SCHEMA_VERSION) {
    return manifest;
  }
  const compact =
    manifest.schemaVersion >= COMPACT_TABLES_SCHEMA_VERSION
      ? compactRouteTables(manifest.routes)
      : undefined;
  const packed =
    manifest.schemaVersion === EXACT_ROUTING_SCHEMA_VERSION
      ? packExactRouting(manifest)
      : undefined;
  return storedWithTables(manifest, compact, packed);
}

/**
 * A publish-time candidate; ordinary manifests keep their existing version and canonical bytes.
 * One of a later version keeps that: what it says a reader of the tables alone would get wrong.
 */
export function compactStoredManifest(
  manifest: ProjectManifest,
): Readonly<Record<string, unknown>> | undefined {
  if (manifest.schemaVersion < TABLES_SCHEMA_VERSION) return undefined;
  const compact = compactRouteTables(manifest.routes);
  if (compact === undefined) return undefined;
  const { schemaVersion } = manifest;
  return storedWithTables(
    schemaVersion > COMPACT_TABLES_SCHEMA_VERSION
      ? manifest
      : { ...manifest, schemaVersion: COMPACT_TABLES_SCHEMA_VERSION },
    compact,
  );
}

/**
 * An opt-in stored representation of an already validated build, sharing its descriptors (v9)
 * or packing its split paths (v10). Return the decoded graph alongside the bytes so admission measures
 * the same shared objects the edge will hold.
 */
export function compactManifestForStorage(
  manifest: ProjectManifest,
  exactPaths = false,
): { readonly manifest: ProjectManifest; readonly serialized: string } | undefined {
  const stored = exactPaths ? exactStoredManifest(manifest) : compactStoredManifest(manifest);
  if (stored === undefined) return undefined;
  const serialized = canonicalJson(stored);
  // Inline copies may still share an object in the builder. Only stored references share
  // one in the edge isolate, so reconstruct from the bytes for the admission calculation.
  const decoded: unknown = JSON.parse(serialized);
  return { manifest: fromStoredManifest(decoded) as ProjectManifest, serialized };
}

function exactStoredManifest(
  manifest: ProjectManifest,
): Readonly<Record<string, unknown>> | undefined {
  // A build with `i18n` lists no exact paths, and its version says what version 10 does not.
  if (
    manifest.schemaVersion < TABLES_SCHEMA_VERSION ||
    manifest.schemaVersion > EXACT_ROUTING_SCHEMA_VERSION ||
    manifest.app.functions === undefined
  )
    return;
  const packed = packExactRouting(manifest);
  if (packed === undefined || !savesExactRouting(manifest, packed)) return;
  return storedWithTables(
    { ...manifest, schemaVersion: EXACT_ROUTING_SCHEMA_VERSION },
    compactRouteTables(manifest.routes),
    packed,
  );
}

function storedWithTables(
  manifest: ProjectManifest,
  compact: ReturnType<typeof compactRouteTables>,
  packed?: ReturnType<typeof packExactRouting>,
): Readonly<Record<string, unknown>> {
  const headers = new TableWriter();
  const conditions = new TableWriter();
  const preloads = new TableWriter();
  const keys = Object.keys(manifest.routes).toSorted(compareCodeUnits);
  const routes = Object.fromEntries(
    keys.flatMap((key) => {
      const entry = manifest.routes[key];
      if (entry === undefined) {
        return [];
      }
      const stored = {
        ...entry,
        headers: headers.placeOf(entry.headers),
        ...compact?.fields(entry),
        ...(entry.bypassFor !== undefined && { bypassFor: conditions.placeOf(entry.bypassFor) }),
        ...(entry.preloads !== undefined && { preloads: preloads.placeOf(entry.preloads) }),
      };
      return [[key, stored]];
    }),
  );
  // A class's members carry conditions only where some remain (`memberRoutesOf`).
  const dynamicRoutes = manifest.dynamicRoutes?.map((route) => {
    const { members } = route;
    if (members?.bypassFor === undefined) {
      return route;
    }
    return { ...route, members: { ...members, bypassFor: conditions.placeOf(members.bypassFor) } };
  });
  const staticFiles = storedFiles(manifest, headers);
  const tables = {
    headers: headers.values,
    ...compact?.tables,
    ...(conditions.values.length > 0 && { conditions: conditions.values }),
    ...(preloads.values.length > 0 && { preloads: preloads.values }),
  };
  const stored: Record<string, unknown> = {
    ...manifest,
    routes,
    ...(dynamicRoutes !== undefined && { dynamicRoutes }),
    ...(staticFiles !== undefined && { staticFiles }),
    tables,
  };
  if (packed !== undefined) {
    delete stored['exactPathnames'];
    delete stored['exactFunctions'];
    stored['exactRouting'] = packed;
  }
  return stored;
}

/**
 * The files as they are stored, in a manifest that says its files store headers
 * (`staticFileHeaders`): one that carries them (`StaticFileEntry.headers`, and those of its
 * spelling under the asset prefix, `assetPrefixHeaders`) names each set by its place in the routes'
 * own table, after the routes' — every `public/` file under one policy shares a set. Placed in the
 * order the stored JSON lists the files, as the routes are, a file's own set before its prefixed
 * one. Any other manifest's files are stored as they are, so one whose files store none stores the
 * bytes it stored before the field — and one that carries headers without saying so, which no build
 * writes, stores them where they are, for its reading to find them there.
 */
function storedFiles(
  manifest: ProjectManifest,
  headers: TableWriter,
): Record<string, unknown> | undefined {
  const files = manifest.staticFiles;
  if (files === undefined || manifest.staticFileHeaders !== true) {
    return undefined;
  }
  const keys = Object.keys(files).toSorted(compareCodeUnits);
  return Object.fromEntries(
    keys.flatMap((key) => {
      const file = files[key];
      return file === undefined ? [] : [[key, storedFile(file, headers)]];
    }),
  );
}

/** Whether a file stores headers: its own name's, or its prefixed spelling's (`storedFiles`). */
function storesFileHeaders(file: StaticFileEntry): boolean {
  return file.headers !== undefined || file.assetPrefixHeaders !== undefined;
}

/**
 * What a manifest of `files` says of them (`staticFileHeaders`): that some file stores headers,
 * said of the files themselves where the manifest is built, so that no manifest says one thing and
 * its files another.
 */
export function headersFlag(
  files: ProjectManifest['staticFiles'],
): Pick<ProjectManifest, 'staticFileHeaders'> {
  const stored = Object.values(files ?? {}).some((file) => storesFileHeaders(file));
  return stored ? { staticFileHeaders: true } : {};
}

/** A file as it is stored: each set it carries named by its place (`storedFiles`). */
function storedFile(file: StaticFileEntry, headers: TableWriter): unknown {
  if (!storesFileHeaders(file)) {
    return file;
  }
  const { headers: own, assetPrefixHeaders: prefixed } = file;
  return {
    ...file,
    ...(own !== undefined && { headers: headers.placeOf(own) }),
    ...(prefixed !== undefined && { assetPrefixHeaders: headers.placeOf(prefixed) }),
  };
}

type Stored = Record<string, unknown>;

function isRecord(value: unknown): value is Stored {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tableOf(tables: Stored, name: keyof Tables): unknown[] {
  const table = tables[name];
  return Array.isArray(table) ? table : [];
}

/**
 * The value a route or a file names by its place in `table`; a place the table does not hold is
 * refused.
 */
function placed(table: readonly unknown[], place: unknown, what: string): unknown {
  if (
    typeof place !== 'number' ||
    !Number.isSafeInteger(place) ||
    place < 0 ||
    place >= table.length
  ) {
    throw new Error(
      `a stored entry names ${what} ${String(place)}, which the manifest's table does not hold`,
    );
  }
  return table[place];
}

/** Optional v9 tables contain only descriptors; table entries never refer to another entry. */
function descriptorTable(stored: Stored, name: 'buildTags' | 'segments'): unknown[] | undefined {
  const value = stored[name];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every(isRecord)) {
    throw new Error(`a stored manifest's ${name} table must contain objects`);
  }
  return value;
}

/** Clone a route's list only if it actually names a place; a fully inline list stays as parsed. */
function readCache(cache: unknown, table: readonly unknown[]): Stored | undefined {
  if (!isRecord(cache) || cache['buildTags'] === undefined) return undefined;
  const tags = cache['buildTags'];
  if (!Array.isArray(tags) || tags.length > MAX_TAGS_PER_ENTRY) {
    throw new Error('invalid stored buildTags list');
  }
  let restored: unknown[] | undefined;
  for (const [index, tag] of (tags as unknown[]).entries()) {
    if (isRecord(tag)) continue;
    const found = placed(table, tag, 'buildTags');
    restored ??= [...(tags as unknown[])];
    restored[index] = found;
  }
  return restored === undefined ? undefined : { ...cache, buildTags: restored };
}

function readSegments(value: unknown, table: readonly unknown[]): Stored | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) throw new Error('invalid stored segments map');
  let restored: Stored | undefined;
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    const segment = value[key];
    if (isRecord(segment)) continue;
    const found = placed(table, segment, 'segments');
    restored ??= { ...value };
    restored[key] = found;
  }
  return restored;
}

/** A route as it is read: what it names by place, put back. */
function readRoute(entry: unknown, tables: Tables): unknown {
  if (!isRecord(entry)) {
    return entry;
  }
  const cache =
    tables.buildTags === undefined ? undefined : readCache(entry['cache'], tables.buildTags);
  const segments =
    tables.segments === undefined ? undefined : readSegments(entry['segments'], tables.segments);
  return {
    ...entry,
    ...(cache !== undefined && { cache }),
    ...(segments !== undefined && { segments }),
    headers: placed(tables.headers, entry['headers'], 'headers'),
    ...(entry['bypassFor'] !== undefined && {
      bypassFor: placed(tables.conditions, entry['bypassFor'], 'conditions'),
    }),
    ...(entry['preloads'] !== undefined && {
      preloads: placed(tables.preloads, entry['preloads'], 'preloads'),
    }),
  };
}

/** A file as it is read: the headers it names by place put back, where it names any. */
function readFile(entry: unknown, tables: Tables): unknown {
  if (!isRecord(entry)) {
    return entry;
  }
  const { headers: own, assetPrefixHeaders: prefixed } = entry;
  if (own === undefined && prefixed === undefined) {
    return entry;
  }
  return {
    ...entry,
    ...(own !== undefined && { headers: placed(tables.headers, own, 'headers') }),
    ...(prefixed !== undefined && {
      assetPrefixHeaders: placed(tables.headers, prefixed, 'headers'),
    }),
  };
}

/**
 * The files as they are read, where the manifest says they name headers by place
 * (`staticFileHeaders`), and nothing to lay over the manifest where it does not — every manifest
 * from before the field, and every build whose rules the edge judges itself. That is asked of the
 * manifest alone, ahead of its first request: not one of its files is looked at, nor copied.
 */
function readFiles(manifest: Stored, tables: Tables): Stored {
  const files = manifest['staticFiles'];
  if (manifest['staticFileHeaders'] !== true || !isRecord(files)) {
    return {};
  }
  const entries = Object.entries(files).map(([key, file]) => [key, readFile(file, tables)]);
  return { staticFiles: Object.fromEntries(entries) };
}

/** A dynamic route as it is read: its members' conditions put back, where they carry any. */
function readDynamicRoute(route: unknown, tables: Tables): unknown {
  const members = isRecord(route) ? route['members'] : undefined;
  if (!isRecord(route) || !isRecord(members) || members['bypassFor'] === undefined) {
    return route;
  }
  const bypassFor = placed(tables.conditions, members['bypassFor'], 'conditions');
  return { ...route, members: { ...members, bypassFor } };
}

/**
 * Whether a manifest of this version names places in its `tables`: no writer of an earlier one
 * did, so a `tables` beside one of those is nothing a writer meant, and its routes are read as
 * they are.
 */
function namesPlaces(version: unknown): boolean {
  return typeof version === 'number' && version >= TABLES_SCHEMA_VERSION;
}

/** Whether one of this version may name a route's build tags and segments by their place as well. */
function sharesDescriptors(version: unknown): boolean {
  return typeof version === 'number' && version >= COMPACT_TABLES_SCHEMA_VERSION;
}

function readTables(
  stored: Stored,
  version: unknown,
  sharedInputs: WeakSet<WeakKey> | undefined,
): Tables {
  const tables: Tables = {
    ...(sharesDescriptors(version) && {
      buildTags: descriptorTable(stored, 'buildTags') ?? [],
      segments: descriptorTable(stored, 'segments') ?? [],
    }),
    headers: tableOf(stored, 'headers'),
    conditions: tableOf(stored, 'conditions'),
    preloads: tableOf(stored, 'preloads'),
  };
  if (sharedInputs !== undefined) {
    for (const table of Object.values(tables) as unknown[][]) {
      for (const value of table) {
        if (typeof value === 'object' && value !== null) sharedInputs.add(value);
      }
    }
  }
  return tables;
}

/** A file's entry without the headers a deploy worked out of the rules for it. */
function withoutRuleHeaders(entry: unknown): unknown {
  if (!isRecord(entry)) {
    return entry;
  }
  const file = { ...entry };
  delete file['headers'];
  delete file['assetPrefixHeaders'];
  return file;
}

/**
 * A manifest 0.10.0 or 0.11.0 wrote for an application with `i18n`, by the names one is written with
 * since. It carries every rule of `next.config` as they do, and says which path each is matched on as
 * `i18n`, for `localeRouting`. The headers no condition limits it holds a second time, beside its
 * routes (`foldedHeaderRules`) and on its files (`staticFileHeaders`), for an edge from before it:
 * laid over what the rules set on a request, those would take their place.
 */
function withLocaleRouting(manifest: Stored): Stored {
  const { i18n, ...rest } = manifest;
  if (!isRecord(i18n)) {
    return manifest;
  }
  const { staticFileAssetPrefix: prefix, staticFileHeaders, staticFiles: files } = rest;
  const read: Stored = {
    ...rest,
    localeRouting: { ...i18n, ...(isRecord(prefix) && { assetPrefix: prefix['assetPrefix'] }) },
    ...(staticFileHeaders === true &&
      isRecord(files) && {
        staticFiles: Object.fromEntries(
          Object.entries(files).map(([key, file]) => [key, withoutRuleHeaders(file)]),
        ),
      }),
  };
  delete read['foldedHeaderRules'];
  delete read['staticFileHeaders'];
  return read;
}

/**
 * A stored manifest as it is read: what its routes name by place in `tables` put back, so a
 * manifest reads the same however it was stored. Every route sharing a value is handed the one
 * object. A manifest without `tables`, or of a version before them (`namesPlaces`), is handed back
 * as it is, but for one that names its locales as 0.10.0 and 0.11.0 did (`withLocaleRouting`), and
 * so is anything that is not a manifest at all, for the schema to refuse.
 */
export function fromStoredManifest(parsed: unknown, sharedInputs?: WeakSet<WeakKey>): unknown {
  if (!isRecord(parsed)) return parsed;
  const restored =
    parsed['schemaVersion'] === EXACT_ROUTING_SCHEMA_VERSION &&
    Object.hasOwn(parsed, 'exactRouting')
      ? restoreExactRouting(parsed)
      : parsed;
  const named = withLocaleRouting(restored);
  if (!isRecord(named['tables']) || !namesPlaces(named['schemaVersion'])) return named;
  const { tables: stored, ...manifest } = named;
  const tables = readTables(stored, manifest['schemaVersion'], sharedInputs);
  const listed = manifest['routes'];
  const routes = isRecord(listed)
    ? Object.fromEntries(
        Object.entries(listed).map(([key, entry]) => [key, readRoute(entry, tables)]),
      )
    : listed;
  const classes = manifest['dynamicRoutes'];
  const dynamicRoutes = Array.isArray(classes)
    ? classes.map((route) => readDynamicRoute(route, tables))
    : classes;
  return {
    ...manifest,
    routes,
    ...(dynamicRoutes !== undefined && { dynamicRoutes }),
    ...readFiles(manifest, tables),
  };
}

const MAX_UTF8_BYTES_PER_UNIT = 3;

/** Bound serialized input before parsing; small manifests do not need a second encoded copy. */
export function readManifestJson(json: string, maximumBytes: number): unknown {
  if (
    json.length > maximumBytes ||
    (json.length > maximumBytes / MAX_UTF8_BYTES_PER_UNIT &&
      encodeUtf8(json).byteLength > maximumBytes)
  ) {
    throw new Error(`a manifest may hold at most ${maximumBytes} bytes`);
  }
  return JSON.parse(json);
}
