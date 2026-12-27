import type { GenerationTag } from '@stayingupwind/core/cache';
import {
  COMPACT_TABLES_SCHEMA_VERSION,
  EXACT_ROUTING_SCHEMA_VERSION,
  type ProjectManifest,
  type RouteSegment,
} from '@stayingupwind/core/manifest';
import { encodeUtf8 } from '@stayingupwind/core/util';

const KIB = 1024;
const MIB = KIB * KIB;

/**
 * What an edge isolate holds shells, delivery records and manifests within, and so the most one
 * manifest may be charged (`manifestCharge`). With the pointers, the member ids and the caches
 * bounded by count, each full, everything an isolate holds comes to about 70 MiB of its 128 MB, as
 * measured: the rest is the runtime's own, and the bodies in flight. Here rather than in the edge
 * alone, because a deployment is refused a manifest past it (`oversizedManifest`,
 * `@stayingupwind/deploy/manifest`): an isolate would hold none of it, and the deployment's every
 * request would be passed through without it, its `_next/` files among them.
 */
const EDGE_ISOLATE_BUDGET_MIB = 40;
export const EDGE_ISOLATE_BUDGET_BYTES = EDGE_ISOLATE_BUDGET_MIB * MIB;

/**
 * A manifest is measured by the UTF-8 bytes of the JSON it was parsed from, and takes more held
 * parsed — how much more turns on how many objects it is made of rather than on its bytes, since
 * each is a header, keys and a table of slots whatever it holds. As measured: 1.4 to 1.6 times its
 * JSON when it lists routes and files, 2.5 to 3.5 for tens of thousands of rules, 6.8 for two
 * hundred thousand exact pathnames of four characters. So a manifest is charged 1.5 times its JSON
 * and 80 bytes for each of its entries — a route, a file, a pathname — and for each object of each
 * rule, which is more than every one of those took.
 */
const MANIFEST_JSON_FACTOR = 1.5;
const NEEDS_JSON_ENCODING = /[^\u{20}-\u{7E}]|["\\]/u;
const MANIFEST_OBJECT_BYTES = 80;
/** The retained pointer for every array position, including positions naming the same tag. */
const ARRAY_SLOT_BYTES = 8;
const FALLBACK_ENTRY_OBJECTS = 4;
/**
 * Each pathname a split deployment names an app Function for (`exactFunctions`) is charged 48 bytes
 * beside its JSON. It is a pathname `exactPathnames` lists as well (`withFunctions`,
 * `@stayingupwind/core/bundle`), which both tables key on as one string once parsed, and the name
 * it maps to is one of a few every entry shares, so what an entry adds is its share of a table of
 * its own, which doubles as it fills. As measured in Node 24 with the JSON held parsed, for
 * pathnames of four characters each named a Function, that came to 63 bytes an entry at two
 * hundred thousand of them — 30.0 MB held, charged 24.6 MB without these — and to 72, the most, at
 * 174,800, just after the table grew: 29.4 MB held, charged 21.4 MB. An entry's JSON, 16 bytes
 * charged one and a half times, comes to 24 of those 72, and 48 covers the rest. At 80, as for an
 * entry of its own, each would be charged 104 bytes, more than any took, and a manifest of such
 * pathnames refused past some 207 thousand of them rather than 245 thousand. A compact route's
 * segment map also keeps a keyed slot for every pathname that points to a shared descriptor.
 */
const PATHNAME_TABLE_BYTES = 48;

/** A rule as a manifest lists one: a pattern, and perhaps conditions and headers. */
interface RuleObjects {
  readonly has?: readonly unknown[] | undefined;
  readonly missing?: readonly unknown[] | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly documentHeaders?: Readonly<Record<string, string>> | undefined;
  readonly documentRecoverySources?: Readonly<Record<string, string>> | undefined;
  readonly members?:
    | {
        readonly bypassFor?: readonly unknown[] | undefined;
        readonly keyedBy?: readonly unknown[] | undefined;
      }
    | undefined;
}

function keysOf(record: Readonly<Record<string, unknown>> | undefined): number {
  if (record === undefined) {
    return 0;
  }
  return Object.keys(record).length;
}

/** A list and what is in it. */
function listObjects(list: readonly unknown[] | undefined): number {
  return list === undefined ? 0 : 1 + list.length;
}

/** Rule-local containers, excluding the two collections whose physical identities may be shared. */
function ruleContainers(rule: RuleObjects): number {
  let objects = 1 + listObjects(rule.has) + listObjects(rule.missing);
  objects += (rule.headers === undefined ? 0 : 1) + (rule.documentHeaders === undefined ? 0 : 1);
  const members = rule.members;
  if (members !== undefined) {
    objects += 1 + (members.keyedBy === undefined ? 0 : 1);
  }
  return objects;
}

/** A recovery-source map is charged once across both header-rule lists. */
function recoveryObjects(
  sources: Readonly<Record<string, string>>,
  seen: WeakSet<Readonly<Record<string, string>>>,
): number {
  if (seen.has(sources)) {
    return 0;
  }
  seen.add(sources);
  return 1;
}

/** The objects rules are made of: each rule, its conditions and their lists, and its headers. */
function ruleObjects(
  rules: readonly RuleObjects[] | undefined,
  following?: readonly RuleObjects[],
): number {
  let objects = 0;
  let memberConditions: WeakSet<readonly unknown[]> | undefined;
  let recoveryMaps: WeakSet<Readonly<Record<string, string>>> | undefined;
  let list = rules ?? following;
  let next = rules === undefined ? undefined : following;
  while (list !== undefined) {
    for (const rule of list) {
      objects += ruleContainers(rule);
      const sources = rule.documentRecoverySources;
      if (sources !== undefined) {
        recoveryMaps ??= new WeakSet();
        objects += recoveryObjects(sources, recoveryMaps);
      }
      const conditions = rule.members?.bypassFor;
      if (conditions === undefined) {
        continue;
      }
      // Digest-vouched reads restore one table array for every member that shares it.
      memberConditions ??= new WeakSet();
      if (!memberConditions.has(conditions)) {
        memberConditions.add(conditions);
        objects += listObjects(conditions);
      }
    }
    list = next;
    next = undefined;
  }
  return objects;
}

/** A compact route keeps its own list and positions. Several positions can name one tag. */
function tagListCharge(tags: readonly GenerationTag[], seen: WeakSet<GenerationTag>): number {
  let bytes = MANIFEST_OBJECT_BYTES + ARRAY_SLOT_BYTES * tags.length;
  for (const tag of tags) {
    if (!seen.has(tag)) {
      seen.add(tag);
      bytes += MANIFEST_OBJECT_BYTES;
    }
  }
  return bytes;
}

/** A route keeps a pathname map. Each distinct stored descriptor owns its artifact and encodings. */
function segmentMapCharge(
  segments: Readonly<Record<string, RouteSegment>>,
  seen: WeakSet<RouteSegment>,
): number {
  let bytes = MANIFEST_OBJECT_BYTES;
  for (const segment of Object.values(segments)) {
    bytes += PATHNAME_TABLE_BYTES;
    if (!seen.has(segment)) {
      seen.add(segment);
      // The descriptor and identity artifact; each optional encoding belongs to this descriptor.
      bytes +=
        MANIFEST_OBJECT_BYTES *
        (2 + (segment.encodings === undefined ? 0 : 1 + keysOf(segment.encodings)));
    }
  }
  return bytes;
}

/** Every route keeps its own entry. Earlier formats charge the build memberships inline. */
function routeCharge(manifest: ProjectManifest): number {
  const routes = Object.values(manifest.routes);
  let bytes = MANIFEST_OBJECT_BYTES * routes.length;
  if (manifest.schemaVersion < COMPACT_TABLES_SCHEMA_VERSION) {
    for (const route of routes) {
      bytes += MANIFEST_OBJECT_BYTES * listObjects(route.cache?.buildTags);
    }
    return bytes;
  }
  let tags: WeakSet<GenerationTag> | undefined;
  let segments: WeakSet<RouteSegment> | undefined;
  for (const route of routes) {
    const buildTags = route.cache?.buildTags;
    if (buildTags !== undefined) {
      tags ??= new WeakSet();
      bytes += tagListCharge(buildTags, tags);
    }
    if (route.segments !== undefined) {
      segments ??= new WeakSet();
      bytes += segmentMapCharge(route.segments, segments);
    }
  }
  return bytes;
}

/**
 * The header sets a manifest's files store (`StaticFileEntry.headers`), each charged once however
 * many files name it: a stored manifest holds a set once in its tables, and reading it hands every
 * file sharing the set the one object (`fromStoredManifest`). Counted by that object, as a class's
 * shared conditions are (`ruleObjects`) — so a manifest assembled before it is stored, whose files
 * each hold a copy, is charged for every copy, which is more than its reading takes. Asked only of a
 * manifest that says its files store any (`staticFileHeaders`): every other one is charged as it
 * was, with not one of its files looked at again.
 */
function fileHeaderObjects(manifest: ProjectManifest): number {
  const files = manifest.staticFiles;
  if (files === undefined || manifest.staticFileHeaders !== true) {
    return 0;
  }
  const sets = new WeakSet<Readonly<Record<string, string>>>();
  let objects = 0;
  for (const file of Object.values(files)) {
    // A file's own set, and the one its spelling under the asset prefix is set where that differs.
    for (const headers of [file.headers, file.assetPrefixHeaders]) {
      if (headers !== undefined && !sets.has(headers)) {
        sets.add(headers);
        objects += 1;
      }
    }
  }
  return objects;
}

/** What a manifest says of its application's locales: the record, its lists, and what they hold. */
function localeObjects({ localeRouting }: ProjectManifest): number {
  return localeRouting === undefined
    ? 0
    : 1 + listObjects(localeRouting.locales) + listObjects(localeRouting.domains);
}

/**
 * The files and pathnames a manifest lists, and the objects of its rules. A pathname found
 * to be of a gated route (`gatedPathnames`) is charged as an entry of its own: unlike one a split
 * deployment names a Function for, it may be a template no other table lists.
 */
function manifestObjects(manifest: ProjectManifest, exactPathCount: number): number {
  let bodies = 0;
  if (manifest.routeBodies !== undefined) {
    // The table, each entry and its optional condition list/objects are held beside the JSON.
    bodies = 1;
    for (const entry of Object.values(manifest.routeBodies)) {
      bodies += 1 + listObjects(entry.bypassFor);
    }
  }
  if (manifest.staticPages !== undefined) {
    bodies += 1;
    for (const entry of Object.values(manifest.staticPages)) {
      bodies += 1 + listObjects(entry.bypassFor) + (entry.parameters === undefined ? 0 : 1);
    }
  }
  if (manifest.pagesFallbacks !== undefined) {
    bodies += 1;
    for (const entry of Object.values(manifest.pagesFallbacks)) {
      const { encodings } = entry.shell;
      bodies +=
        FALLBACK_ENTRY_OBJECTS +
        listObjects(entry.bypassFor) +
        (encodings === undefined ? 0 : 1 + Object.keys(encodings).length);
    }
  }
  return (
    bodies +
    keysOf(manifest.staticFiles) +
    fileHeaderObjects(manifest) +
    exactPathCount +
    keysOf(manifest.filesystemPages) +
    keysOf(manifest.gates) +
    keysOf(manifest.gatedPathnames) +
    ruleObjects(manifest.dynamicRoutes) +
    ruleObjects(manifest.reservedRoutes) +
    ruleObjects(manifest.headerRules, manifest.foldedHeaderRules) +
    ruleObjects(manifest.middleware?.matchers) +
    localeObjects(manifest)
  );
}

/**
 * Both restored maps still occupy their ordinary slots. Bound the JSON bytes the compact
 * representation removed: each exact member omits `:true,`, each owner omits its quoted name
 * and punctuation, and a spelling in both maps was quoted twice. The packed field names and
 * group delimiters already cost more than the two former field names. This is calculated from
 * the decoded entries, independent of any size claimed by a publisher.
 */
function expandedExactBytes(manifest: ProjectManifest, exactPathCount: number): number {
  if (manifest.schemaVersion !== EXACT_ROUTING_SCHEMA_VERSION) return 0;
  const { exactFunctions, exactPathnames } = manifest;
  if (exactFunctions === undefined || exactPathnames === undefined) return 0;
  let bytes = ':true,'.length * exactPathCount;
  for (const path in exactFunctions) {
    if (!Object.hasOwn(exactFunctions, path)) continue;
    const owner = exactFunctions[path];
    if (owner === undefined) continue;
    bytes += owner.length + ':"",'.length;
    if (Object.hasOwn(exactPathnames, path)) {
      // Ordinary ASCII pathnames encode verbatim between quotes; allocate only for exceptions.
      bytes += NEEDS_JSON_ENCODING.test(path)
        ? encodeUtf8(JSON.stringify(path)).byteLength
        : path.length + 2;
    }
  }
  return bytes;
}

/**
 * What a manifest is charged: all of what it takes, however much. Whatever deploys refuses a
 * manifest past `MAX_MANIFEST_BYTES` of JSON, but not one of that size that lists hundreds of
 * thousands of short entries. Such a manifest may take the whole budget rather than half of it —
 * it is every route of a deployment, read by each of its requests, and one a large site publishes
 * honestly comes to more than half — and one past the whole budget is not held at all: its
 * deployment is passed through, as for a manifest that does not parse (`getManifest`). Charged
 * less than it takes, it was held as if it fit, and two of them could take the isolate's memory.
 */
export function manifestCharge(manifest: ProjectManifest, jsonBytes: number): number {
  const exactPathCount = keysOf(manifest.exactPathnames);
  return (
    MANIFEST_JSON_FACTOR * (jsonBytes + expandedExactBytes(manifest, exactPathCount)) +
    routeCharge(manifest) +
    MANIFEST_OBJECT_BYTES * manifestObjects(manifest, exactPathCount) +
    PATHNAME_TABLE_BYTES * keysOf(manifest.exactFunctions)
  );
}
