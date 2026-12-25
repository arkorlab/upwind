import {
  buildProjectManifest,
  COMPACT_TABLES_SCHEMA_VERSION,
  type DynamicRoute,
  MAX_MANIFEST_BYTES,
  parseProjectManifest,
  type ProjectManifest,
  serializeManifest,
  type RouteEntry,
  type RouteSegment,
} from '@stayingupwind/core/manifest';
import { encodeUtf8 } from '@stayingupwind/core/util';
import { describe, expect, it } from 'vitest';

import { EDGE_ISOLATE_BUDGET_BYTES, manifestCharge } from '../src/delivery/manifest-charge.ts';

const DATE = '2026-10-18T00:00:00.000Z';
const RULE = { sourceRegex: '^/([^/]+)$' };
const MEMBER = { route: '/[id]', kind: 'app-page' as const };
const CONDITION = { type: 'host' as const };
/** A member-heavy manifest whose table remains small when its routes share conditions. */
const MANY_RULES = 1000;
const MANY_CONDITIONS = 600;

describe('the memory held by complete route-body mappings', () => {
  it('charges the table, entry, condition array and each condition beside JSON', () => {
    const plain = manifestOf([]);
    const body = {
      pathname: '/icon',
      route: '/icon',
      entryId: 'entry_icon',
      function: 'app-2',
      bypassFor: [{ type: 'header' as const, key: 'x-bypass', value: 'yes' }],
    };
    const listed = { ...plain, routeBodies: { '/icon': body } };

    expect(manifestCharge(listed, 0) - manifestCharge(plain, 0)).toBe(4 * 80);
  });
});

describe('the memory held by the segments an application’s routes write out themselves', () => {
  it('charges the list and each segment beside JSON, and nothing where there is none', () => {
    const plain = manifestOf([]);
    const charged = (spelledSegments: string[]) =>
      manifestCharge({ ...plain, spelledSegments }, 0) - manifestCharge(plain, 0);

    expect(charged(['@team', "it's"])).toBe(3 * 80);
    expect(charged([])).toBe(80);
  });
});

function manifestOf(
  dynamicRoutes: readonly DynamicRoute[],
  options: {
    readonly gates?: Readonly<Record<string, string>>;
    readonly gatedPathnames?: Readonly<Record<string, string>>;
    readonly staticFileRequestKeys?: boolean;
  } = {},
) {
  return buildProjectManifest({
    projectId: 'manifest-memory',
    runId: 'run',
    generatedAt: DATE,
    originHost: 'manifest.example',
    deployment: { assetSetHash: 'a'.repeat(64), observedAt: DATE },
    routes: [],
    app: { deploymentId: 'dpl_manifestMemory', scriptName: 'manifest-app' },
    dynamicRoutes,
    ...options,
  });
}

describe('the memory held by a manifest’s member routes', () => {
  it.each([false, true])(
    'charges every route build tag array and object even for shared input: %s',
    (shared) => {
      const tags = [{ kind: 'next-explicit' as const, value: 'posts' }];
      const route: RouteEntry = {
        pathname: '/first',
        status: 200,
        shell: {
          sha256: 'a'.repeat(64),
          byteLength: 1,
          contentType: 'text/html',
          encoding: 'identity',
        },
        headers: {},
        cache: { entryId: 'entry', kind: 'app-page', delivery: 'complete' },
      };
      const base = manifestOf([]);
      const plain = {
        ...base,
        routes: { '/first': route, '/second': { ...route, pathname: '/second' } },
      };
      const listed = {
        ...plain,
        routes: {
          '/first': { ...route, cache: { ...route.cache!, buildTags: tags } },
          '/second': {
            ...route,
            pathname: '/second',
            cache: { ...route.cache!, buildTags: shared ? tags : tags.map((tag) => ({ ...tag })) },
          },
        },
      };

      const parsed = parseProjectManifest(serializeManifest(listed));

      expect(manifestCharge(listed, 0) - manifestCharge(plain, 0)).toBe(80 * 4);
      expect(parsed.routes['/first']?.cache?.buildTags).not.toBe(
        parsed.routes['/second']?.cache?.buildTags,
      );
      expect(manifestCharge(parsed, 0) - manifestCharge(plain, 0)).toBe(80 * 4);
    },
  );

  it.each([
    { shared: true, objects: 4 },
    { shared: false, objects: 6 },
  ])('charges condition arrays by identity, shared: $shared', ({ shared, objects }) => {
    const first = [{ type: 'host' as const }];
    const second = shared ? first : [{ type: 'host' as const }];
    const plain = manifestOf([RULE, RULE]);
    // The digest-vouched reader restores table references without a schema clone.
    const listed = {
      ...plain,
      dynamicRoutes: [
        { ...RULE, members: { ...MEMBER, bypassFor: first } },
        { ...RULE, members: { ...MEMBER, bypassFor: second } },
      ],
    };

    expect(manifestCharge(listed, 0) - manifestCharge(plain, 0)).toBe(80 * objects);
  });

  it.each<{ members?: DynamicRoute['members']; objects: number }>([
    { objects: 0 },
    { members: MEMBER, objects: 1 },
    { members: { ...MEMBER, bypassFor: [] }, objects: 2 },
    { members: { ...MEMBER, bypassFor: [CONDITION] }, objects: 3 },
    {
      members: { ...MEMBER, bypassFor: [CONDITION, CONDITION], keyedBy: ['id'] },
      objects: 5,
    },
  ])('charges member containers and conditions beside their JSON: %j', (example) => {
    const plain = manifestOf([RULE]);
    const listed = manifestOf([{ ...RULE, members: example.members }]);
    const plainBytes = encodeUtf8(serializeManifest(plain)).byteLength;
    const listedBytes = encodeUtf8(serializeManifest(listed)).byteLength;

    // The existing model charges 80 bytes per object, separately from 1.5 times stored JSON.
    expect(
      manifestCharge(listed, listedBytes) -
        manifestCharge(plain, plainBytes) -
        1.5 * (listedBytes - plainBytes),
    ).toBe(80 * example.objects);
  });

  it.each([
    { shared: true, conditions: MANY_CONDITIONS },
    { shared: false, conditions: 420 },
  ])('charges the physical parsed graph, shared table: $shared', ({ shared, conditions }) => {
    const manifest = manifestOf(
      Array.from({ length: MANY_RULES }, () => {
        return {
          ...RULE,
          members: {
            ...MEMBER,
            bypassFor: Array.from({ length: conditions }, () => CONDITION),
          },
        };
      }),
    );
    const serialized = shared ? serializeManifest(manifest) : JSON.stringify(manifest);
    const parsed = parseProjectManifest(serialized);
    const bytes = encodeUtf8(serialized).byteLength;
    const ordinary = manifestOf([{ ...RULE, members: { ...MEMBER, bypassFor: [CONDITION] } }]);
    const ordinaryBytes = encodeUtf8(serializeManifest(ordinary)).byteLength;

    expect(bytes).toBeLessThan(MAX_MANIFEST_BYTES);
    expect(parsed.dynamicRoutes?.[0]?.members?.bypassFor).toHaveLength(conditions);
    expect(
      parsed.dynamicRoutes?.[0]?.members?.bypassFor ===
        parsed.dynamicRoutes?.[1]?.members?.bypassFor,
    ).toBe(shared);
    expect(manifestCharge(parsed, bytes) > EDGE_ISOLATE_BUDGET_BYTES).toBe(!shared);
    expect(manifestCharge(ordinary, ordinaryBytes)).toBeLessThan(EDGE_ISOLATE_BUDGET_BYTES);
  });
});

const SEGMENT_ARTIFACT = {
  sha256: 'd'.repeat(64),
  byteLength: 12,
  contentType: 'text/x-component',
  encoding: 'identity' as const,
};

function encodedSegment(): RouteSegment {
  return {
    artifact: { ...SEGMENT_ARTIFACT },
    encodings: {
      br: { ...SEGMENT_ARTIFACT, encoding: 'br' },
      gzip: { ...SEGMENT_ARTIFACT, encoding: 'gzip', crc32: 1 },
    },
  };
}

function compactRoute(pathname: string): RouteEntry {
  return {
    pathname,
    status: 200,
    shell: SEGMENT_ARTIFACT,
    headers: {},
    cache: { entryId: pathname, kind: 'app-page', delivery: 'complete' },
  };
}

describe('the memory held by compact route tables', () => {
  const plain = {
    ...manifestOf([]),
    schemaVersion: COMPACT_TABLES_SCHEMA_VERSION,
    routes: { '/first': compactRoute('/first'), '/second': compactRoute('/second') },
  } satisfies ProjectManifest;
  const tag = { kind: 'next-explicit' as const, value: 'a-shared-cache-membership' };

  it('charges each retained list slot and map slot even when every slot refers to one value', () => {
    const routes = Object.fromEntries(
      Object.entries(plain.routes).map(([name, route]) => {
        return [
          name,
          {
            ...route,
            cache: { ...route.cache!, buildTags: [{ ...tag }, { ...tag }] },
            segments: { '/layout': encodedSegment(), '/page': encodedSegment() },
          },
        ];
      }),
    );
    const assembled = { ...plain, routes };
    const stored = serializeManifest(assembled);
    const parsed = parseProjectManifest(stored);
    const first = parsed.routes['/first']!;
    const second = parsed.routes['/second']!;

    expect(first.cache?.buildTags).not.toBe(second.cache?.buildTags);
    expect(first.cache?.buildTags?.[0]).toBe(second.cache?.buildTags?.[1]);
    expect(first.segments).not.toBe(second.segments);
    expect(first.segments?.['/layout']).toBe(second.segments?.['/page']);

    const containersAndSlots = 4 * 80 + 4 * 8 + 4 * 48;
    // A tag plus a descriptor, identity artifact, encodings map, and two encoded artifacts.
    const sharedValues = 6 * 80;

    expect(manifestCharge(parsed, 0) - manifestCharge(plain, 0)).toBe(
      containersAndSlots + sharedValues,
    );
    expect(manifestCharge(assembled, 0) - manifestCharge(plain, 0)).toBe(
      containersAndSlots + 4 * sharedValues,
    );
  });

  it('charges an empty list and map on each route that stores them', () => {
    const first = plain.routes['/first'];
    const listed = {
      ...plain,
      routes: {
        ...plain.routes,
        '/first': { ...first, cache: { ...first.cache!, buildTags: [] }, segments: {} },
      },
    };

    expect(manifestCharge(listed, 0) - manifestCharge(plain, 0)).toBe(2 * 80);
  });

  it.each([3, 4, 5, 6, 7, 8])('keeps the original charge for version %i', (schemaVersion) => {
    const first = plain.routes['/first'];
    const inline = {
      ...plain,
      schemaVersion,
      ...(schemaVersion === 7 && { staticFileRequestKeys: true }),
      routes: {
        ...plain.routes,
        '/first': {
          ...first,
          cache: { ...first.cache!, buildTags: [tag, tag] },
          segments: { '/page': { artifact: SEGMENT_ARTIFACT } },
        },
      },
    };
    const stored = parseProjectManifest(JSON.stringify(inline));

    expect(manifestCharge(stored, 0) - manifestCharge(plain, 0)).toBe(3 * 80);
  });
});

describe('the lookup maps of captured document policies', () => {
  it.each([
    { shared: true, objects: 1 },
    { shared: false, objects: 2 },
  ])('charges physical source maps once across both rule lists: %j', ({ shared, objects }) => {
    const first = { $1: "'sha256-recovery'" };
    const second = shared ? first : { ...first };
    const plain = {
      ...manifestOf([]),
      headerRules: [{ ...RULE, headers: {} }],
      foldedHeaderRules: [{ ...RULE, headers: {} }],
    };
    const listed = {
      ...plain,
      headerRules: [{ ...RULE, headers: {}, documentRecoverySources: first }],
      foldedHeaderRules: [{ ...RULE, headers: {}, documentRecoverySources: second }],
    };

    expect(manifestCharge(listed, 0) - manifestCharge(plain, 0)).toBe(80 * objects);
  });

  it('charges policy-map strings through stored JSON and their parsed container separately', () => {
    const plain = { ...manifestOf([]), headerRules: [{ ...RULE, headers: {} }] };
    const listed = {
      ...plain,
      headerRules: [
        {
          ...RULE,
          headers: {},
          documentRecoverySources: {
            $1: "'sha256-recovery'",
            'content-security-policy': "'sha256-other'",
          },
        },
      ],
    };
    const plainStored = serializeManifest(plain);
    const stored = serializeManifest(listed);
    const parsed = parseProjectManifest(stored);

    expect(parsed.headerRules?.[0]?.documentRecoverySources).toStrictEqual(
      listed.headerRules[0]?.documentRecoverySources,
    );
    expect(
      manifestCharge(parsed, encodeUtf8(stored).byteLength) -
        manifestCharge(plain, encodeUtf8(plainStored).byteLength) -
        1.5 * (encodeUtf8(stored).byteLength - encodeUtf8(plainStored).byteLength),
    ).toBe(80);
  });
});

describe('the additional lookup tables of a gated manifest', () => {
  it.each([
    { gates: 1, pathnames: 2 },
    { gates: 2, pathnames: 3 },
  ])('charges $gates gate names and $pathnames pathname mappings after parsing', (counts) => {
    const gates = Object.fromEntries(
      Array.from({ length: counts.gates }, (_, index) => [`/gate-${index}`, 'protected']),
    );
    const gatedPathnames = Object.fromEntries(
      Array.from({ length: counts.pathnames }, (_, index) => {
        const result: readonly [string, string] = [
          `/member-${index}`,
          `/gate-${index % counts.gates}`,
        ];
        return result;
      }),
    );
    const plain = manifestOf([RULE]);
    const listed = manifestOf([RULE], { gates, gatedPathnames });
    const plainStored = serializeManifest(plain);
    const stored = serializeManifest(listed);
    const parsed = parseProjectManifest(stored);

    expect(parsed.gates).toStrictEqual(gates);
    expect(parsed.gatedPathnames).toStrictEqual(gatedPathnames);
    expect(parsed.gates).not.toBe(gates);
    expect(parsed.gatedPathnames).not.toBe(gatedPathnames);
    // Their strings pay the existing JSON multiplier; each gate entry keeps the conservative
    // 80-byte charge because a gated pathname may be a template no other table lists.
    expect(
      manifestCharge(parsed, encodeUtf8(stored).byteLength) -
        manifestCharge(plain, encodeUtf8(plainStored).byteLength) -
        1.5 * (encodeUtf8(stored).byteLength - encodeUtf8(plainStored).byteLength),
    ).toBe(80 * (counts.gates + counts.pathnames));
  });
});

describe('the request-key static file format', () => {
  it('charges its primitive mode flag through the existing stored JSON multiplier', () => {
    const plain = manifestOf([]);
    const listed = manifestOf([], { staticFileRequestKeys: true });
    const plainStored = serializeManifest(plain);
    const stored = serializeManifest(listed);
    const parsed = parseProjectManifest(stored);
    const extraBytes = encodeUtf8(stored).byteLength - encodeUtf8(plainStored).byteLength;

    expect(parsed.schemaVersion).toBe(7);
    expect(parsed.staticFileRequestKeys).toBe(true);
    expect(extraBytes).toBeGreaterThan(0);
    expect(
      manifestCharge(parsed, encodeUtf8(stored).byteLength) -
        manifestCharge(plain, encodeUtf8(plainStored).byteLength),
    ).toBe(1.5 * extraBytes);
  });
});

/**
 * What an isolate is charged for holding a manifest (`manifestCharge`): what it lists counts, the
 * table of a gated route's pathnames among it, whatever its JSON comes to.
 */

const GENERATED_AT = '2026-10-16T00:00:00.000Z';
const POST = '/posts/[slug]';
/** The class's dynamic route, which every manifest compared lists alike. */
const POST_PATTERN = '^/posts/(?<slug>[^/]+?)(?:/)?$';
/** The same JSON's bytes for every manifest compared, so only what each lists differs. */
const JSON_BYTES = 1000;
/** What an entry of its own is charged (`MANIFEST_OBJECT_BYTES`). */
const ENTRY_BYTES = 80;
/** How many pathnames the gated manifest finds to be of its gated route. */
const GATED = 10;

function gatedManifestOf(gated: number): ProjectManifest {
  const pathnames = Array.from({ length: gated }, (_, at) => `/posts/${String(at)}`);
  return buildProjectManifest({
    projectId: 'p',
    runId: 'r',
    generatedAt: GENERATED_AT,
    originHost: 'app.example',
    deployment: { dplId: 'dpl_a', assetSetHash: 'h', observedAt: GENERATED_AT },
    routes: [],
    app: { deploymentId: 'dpl_a', scriptName: 'app' },
    dynamicRoutes: [{ sourceRegex: POST_PATTERN, ...(gated > 0 && { gated: POST }) }],
    ...(gated > 0 && {
      gates: { [POST]: 'checker' },
      gatedPathnames: Object.fromEntries(pathnames.map((pathname) => [pathname, POST])),
    }),
  });
}

describe('the charge of a manifest that declares gates', () => {
  /** Each is an entry of its own, which no other table need list. */
  it('counts the gate and every pathname found to be of a gated route', () => {
    const ungated = manifestCharge(gatedManifestOf(0), JSON_BYTES);
    const gated = manifestCharge(gatedManifestOf(GATED), JSON_BYTES);

    // The gate, and each pathname of its route.
    expect(gated - ungated).toBe((1 + GATED) * ENTRY_BYTES);
  });
});

describe('the memory held by route-body mappings', () => {
  it('charges the map, entries and bypass conditions separately from their JSON', () => {
    const plain = manifestOf([]);
    const listed = {
      ...plain,
      routeBodies: {
        '/icon': { pathname: '/icon', route: '/icon', entryId: 'icon', bypassFor: [CONDITION] },
      },
    };
    const plainBytes = encodeUtf8(serializeManifest(plain)).byteLength;
    const listedBytes = encodeUtf8(serializeManifest(listed)).byteLength;
    const objects = 4;

    expect(
      manifestCharge(listed, listedBytes) -
        manifestCharge(plain, plainBytes) -
        1.5 * (listedBytes - plainBytes),
    ).toBe(80 * objects);
  });
});

describe('the memory held by trusted static Pages mappings', () => {
  it('charges the optional table and bypass objects beside existing route-body mappings', () => {
    const plain = manifestOf([]);
    const page = {
      pathname: '/page',
      route: '/page',
      entryId: 'entry_page',
      bypassFor: [{ type: 'header' as const, key: 'x-bypass', value: 'yes' }],
    };
    const routeBodies = { '/route': { ...page, pathname: '/route', route: '/route' } };
    const bodies = { ...plain, routeBodies };
    const listed = { ...bodies, staticPages: { '/page': page } };

    expect(manifestCharge(listed, 0) - manifestCharge(bodies, 0)).toBe(4 * 80);
    expect(manifestCharge(listed, 0) - manifestCharge(plain, 0)).toBe(8 * 80);
  });
});

describe('the memory held by version-three Pages authority', () => {
  it('charges concrete parameter objects independently of fixed mappings', () => {
    const plain = manifestOf([]);
    const page = {
      pathname: '/post/first',
      route: '/post/[slug]',
      entryId: 'entry_post',
      staticPagePrivacy: 3 as const,
      parameters: { slug: 'first' },
      dataPathname: '/_next/data/build/post/first.json',
    };
    const listed = { ...plain, schemaVersion: 8 as const, staticPages: { '/post/first': page } };

    expect(manifestCharge(listed, 0) - manifestCharge(plain, 0)).toBe(3 * 80);
  });

  it('charges loading metadata and compressed artifact objects', () => {
    const plain = manifestOf([]);
    const artifact = {
      sha256: 'a'.repeat(64),
      byteLength: 10,
      contentType: 'text/html',
      encoding: 'identity' as const,
    };
    const entry = {
      route: '/post/[slug]',
      staticPagePrivacy: 3 as const,
      dataPathname: '/_next/data/build/post/[slug].json',
      shell: {
        artifact,
        encodings: { gzip: { ...artifact, encoding: 'gzip' as const, crc32: 0 } },
      },
      headers: {},
    };
    const listed = {
      ...plain,
      schemaVersion: 8 as const,
      pagesFallbacks: { '/post/[slug]': entry },
    };

    expect(manifestCharge(listed, 0) - manifestCharge(plain, 0)).toBe(7 * 80);
  });
});

/** A file listed with `headers` stored on it, or none. */
function storedFile(seed: string, headers?: Readonly<Record<string, string>>) {
  return {
    sha256: seed.repeat(64),
    byteLength: 1,
    contentType: 'text/plain',
    immutable: false,
    ...(headers !== undefined && { headers }),
  };
}

/**
 * Four files, each storing what `headersOf` gives it — nothing, where it is not given — and the
 * manifest saying they store some where they do, as one built from them says (`staticFileHeaders`).
 */
function listing(headersOf?: (seed: string) => Readonly<Record<string, string>>): ProjectManifest {
  const seeds = ['a', 'b', 'c', 'd'];
  return {
    ...manifestOf([]),
    staticFiles: Object.fromEntries(
      seeds.map((seed) => [`/${seed}.txt`, storedFile(seed, headersOf?.(seed))]),
    ),
    ...(headersOf !== undefined && { staticFileHeaders: true as const }),
  };
}

const POLICY_SET = { 'x-content-type-options': 'nosniff' };

/**
 * The headers a build with `i18n` stores on its files (`StaticFileEntry.headers`): an object beside
 * the entry for each set, charged once however many files the stored manifest's reading hands it.
 */
describe('the header sets stored on files', () => {
  it('charges each set once for the files that share it, and nothing where none is stored', () => {
    const plain = manifestCharge(listing(), JSON_BYTES);
    const read = parseProjectManifest(serializeManifest(listing(() => POLICY_SET)));
    const other = { 'x-frame-options': 'DENY' };
    const two = listing((seed) => (seed === 'd' ? other : POLICY_SET));

    expect(read.staticFiles?.['/a.txt']?.headers).toBe(read.staticFiles?.['/b.txt']?.headers);
    expect(manifestCharge(read, JSON_BYTES) - plain).toBe(ENTRY_BYTES);
    expect(manifestCharge(two, JSON_BYTES) - plain).toBe(2 * ENTRY_BYTES);
  });

  /** One assembled and not yet stored holds a copy on each file, and is charged for each. */
  it('charges every copy a manifest not read from storage holds', () => {
    const plain = manifestCharge(listing(), JSON_BYTES);
    const copies = listing(() => ({ ...POLICY_SET }));

    expect(manifestCharge(copies, JSON_BYTES) - plain).toBe(4 * ENTRY_BYTES);
  });

  /** A set a file's prefixed spelling is given apart (`assetPrefixHeaders`) is one object more. */
  it('charges the set a prefixed spelling is given apart once as well', () => {
    const plain = manifestCharge(listing(), JSON_BYTES);
    const base = listing(() => POLICY_SET);
    const prefixedSet = { 'x-prefixed': 'yes' };
    const files = Object.entries(base.staticFiles ?? {}).map(([pathname, file]) => {
      const prefixedFile = { ...file, assetPrefixHeaders: prefixedSet };
      return [pathname, prefixedFile] as const;
    });
    const withPrefixed = { ...base, staticFiles: Object.fromEntries(files) };

    expect(manifestCharge(withPrefixed, JSON_BYTES) - plain).toBe(2 * ENTRY_BYTES);
  });

  /**
   * Asked of the manifest alone: one that does not say its files store any has none of them looked
   * at, which a set on a file of it, which no build leaves there, shows by going uncharged.
   */
  it('looks at no file of a manifest that does not say they store any', () => {
    const plain = manifestCharge(listing(), JSON_BYTES);
    const unsaid = { ...listing(() => POLICY_SET) };
    delete unsaid.staticFileHeaders;

    expect(manifestCharge(unsaid, JSON_BYTES) - plain).toBe(0);
  });
});

describe('what a manifest says of its application’s i18n', () => {
  it('charges the record, its lists and each domain of it', () => {
    const plain = manifestOf([]);
    const i18n = { basePath: '', locales: ['en', 'fr'], defaultLocale: 'en' };
    const domains = [
      { domain: 'example.fr', defaultLocale: 'fr' },
      { domain: 'example.com', defaultLocale: 'en' },
    ];
    const base = manifestCharge(plain, JSON_BYTES);

    expect(manifestCharge({ ...plain, i18n }, JSON_BYTES) - base).toBeGreaterThanOrEqual(
      2 * ENTRY_BYTES,
    );
    expect(manifestCharge({ ...plain, i18n: { ...i18n, domains } }, JSON_BYTES)).toBe(
      manifestCharge({ ...plain, i18n }, JSON_BYTES) + (1 + domains.length) * ENTRY_BYTES,
    );
  });
});

describe('split exact path storage', () => {
  it('charges the restored split pathname tables even when their serialized spellings were shared', () => {
    const paths = Array.from({ length: 30 }, (_, i) => `/catalog/"商品"/${i}`);
    const exactPathnames = Object.fromEntries(paths.map((path) => [path, true as const]));
    const exactFunctions = Object.fromEntries(paths.map((path) => [path, 'app-2']));
    const base = manifestOf([]);
    const split = {
      ...base,
      schemaVersion: 9 as const,
      exactPathnames,
      exactFunctions,
      app: { ...base.app, functions: { 'app-2': 'two' } },
    };
    const packed = { ...split, schemaVersion: 10 as const };
    const oldBytes = encodeUtf8(serializeManifest(split)).byteLength;
    const packedBytes = encodeUtf8(serializeManifest(packed)).byteLength;

    expect(packedBytes).toBeLessThan(oldBytes);
    expect(manifestCharge(packed, packedBytes)).toBeGreaterThanOrEqual(
      manifestCharge(split, oldBytes),
    );
  });
});
