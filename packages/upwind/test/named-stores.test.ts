import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { type PublishedResources, RESOURCES_SYMBOL_KEY } from '../../core/src/paas/resources.ts';
import { UPWIND_CONFIG_FILES } from '../src/config-files.ts';
import type { AdapterConfig } from '../src/deploy/config.ts';
import {
  type KeptStores,
  keptStores,
  localEntries,
  type LocalStorageEntry,
  type NamedStore,
} from '../src/resources/local-bindings.ts';
import { runtimeOptions } from '../src/resources/local-runtime-options.ts';
import { startLocalResources } from '../src/resources/local.ts';
import {
  bindableStores,
  namedStores,
  rememberedStores,
  rememberStores,
  storesNamedIn,
} from '../src/resources/named-stores.ts';

const DEFAULTS = [
  { name: 'UPWIND_D1', type: 'd1', storageName: 'UPWIND_D1' },
  { name: 'UPWIND_KV', type: 'kv_namespace', storageName: 'UPWIND_KV' },
  { name: 'UPWIND_R2', type: 'r2_bucket', storageName: 'UPWIND_R2' },
];

/** The local stores of a project that names these, and declares nothing else. */
function entriesFor(
  named: readonly NamedStore[],
  remembered: KeptStores = {},
): LocalStorageEntry[] {
  return localEntries([], [], [], { named, remembered });
}

/** The warnings of a test, kept out of the runner's output. */
function quietWarnings(): { readonly said: () => string[] } {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {
    // Read by the test that expects one.
  });
  return { said: () => warn.mock.calls.map(([line]) => String(line)) };
}

function published(): PublishedResources['resources'] {
  const symbols = globalThis as Record<symbol, unknown>;
  return (symbols[Symbol.for(RESOURCES_SYMBOL_KEY)] as PublishedResources).resources;
}

/** A configuration with no `deploy` section, as the adapter reads one. */
function readsNoDeploy(): Promise<AdapterConfig> {
  return Promise.resolve({ file: 'upwind.json' });
}

describe('the local stores of a project that names its own', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('binds the three defaults where the project names none', () => {
    expect(localEntries([])).toStrictEqual(DEFAULTS);
    expect(entriesFor([])).toStrictEqual(DEFAULTS);
  });

  it('binds a named store in place of the default of its kind, over the same data', () => {
    expect(entriesFor([{ name: 'SESSIONS', type: 'kv_namespace' }])).toStrictEqual([
      DEFAULTS[0],
      { name: 'SESSIONS', type: 'kv_namespace', storageName: 'UPWIND_KV' },
      DEFAULTS[2],
    ]);
  });

  it('gives the first of several the data the default held, and the others their own', () => {
    const entries = entriesFor([
      { name: 'SESSIONS', type: 'kv_namespace' },
      { name: 'ORDERS', type: 'd1' },
      { name: 'CACHE', type: 'kv_namespace' },
      { name: 'ARCHIVE', type: 'd1' },
      { name: 'UPLOADS', type: 'r2_bucket' },
    ]);

    expect(entries).toStrictEqual([
      { name: 'ORDERS', type: 'd1', storageName: 'UPWIND_D1' },
      { name: 'ARCHIVE', type: 'd1' },
      { name: 'SESSIONS', type: 'kv_namespace', storageName: 'UPWIND_KV' },
      { name: 'CACHE', type: 'kv_namespace' },
      { name: 'UPLOADS', type: 'r2_bucket', storageName: 'UPWIND_R2' },
    ]);
  });

  it('goes on giving that data to the store an earlier run chose, wherever the list has it now', () => {
    // `ORDERS` was the only database when a run first named one. `ANALYTICS` was added above it.
    const named = [
      { name: 'ANALYTICS', type: 'd1' },
      { name: 'ORDERS', type: 'd1' },
    ] as const;

    expect(keptStores(named, { d1: 'ORDERS' })).toStrictEqual({ d1: 'ORDERS' });
    expect(entriesFor(named, { d1: 'ORDERS' })).toStrictEqual([
      { name: 'ANALYTICS', type: 'd1' },
      { name: 'ORDERS', type: 'd1', storageName: 'UPWIND_D1' },
      DEFAULTS[1],
      DEFAULTS[2],
    ]);
    // With nothing remembered the first is chosen, which is what a first run writes down.
    expect(keptStores(named)).toStrictEqual({ d1: 'ANALYTICS' });
  });

  it('leaves that data with a store the project no longer lists, and the others with their own', () => {
    // `ORDERS` was chosen, and is gone from the list. `ANALYTICS` has rows of its own by now, and
    // opening it on the tables of `ORDERS` would hide them.
    const named = [{ name: 'ANALYTICS', type: 'd1' }] as const;

    expect(entriesFor(named, { d1: 'ORDERS' })).toStrictEqual([
      { name: 'ANALYTICS', type: 'd1' },
      DEFAULTS[1],
      DEFAULTS[2],
    ]);
    // The record stays, so `ORDERS` opens on its tables when the project lists it again.
    expect(keptStores(named, { d1: 'ORDERS' })).toStrictEqual({ d1: 'ORDERS' });
    // And a project that goes back to naming none reads them through the default.
    expect(entriesFor([], { d1: 'ORDERS' })).toStrictEqual(DEFAULTS);
    expect(keptStores([], { d1: 'ORDERS' })).toStrictEqual({ d1: 'ORDERS' });
  });

  it('gives it on a first run to the store that is named as the default, wherever the list has it', () => {
    const named = [
      { name: 'ORDERS', type: 'd1' },
      { name: 'UPWIND_D1', type: 'd1' },
    ] as const;

    expect(keptStores(named)).toStrictEqual({ d1: 'UPWIND_D1' });
    expect(entriesFor(named).slice(0, 2)).toStrictEqual([
      { name: 'ORDERS', type: 'd1' },
      { name: 'UPWIND_D1', type: 'd1', storageName: 'UPWIND_D1' },
    ]);
  });

  it('leaves it with the store an earlier run chose when one named as the default is added', () => {
    // Given to `UPWIND_D1`, the rows of `ORDERS` would be read under the other name, and would stay
    // with it when the project takes that name off its list again.
    const orders = { name: 'ORDERS', type: 'd1' } as const;
    const added = { name: 'UPWIND_D1', type: 'd1' } as const;

    expect(keptStores([added, orders], { d1: 'ORDERS' })).toStrictEqual({ d1: 'ORDERS' });
    expect(entriesFor([added, orders], { d1: 'ORDERS' }).slice(0, 2)).toStrictEqual([
      { name: 'UPWIND_D1', type: 'd1', storageName: 'UPWIND_D1-named' },
      { name: 'ORDERS', type: 'd1', storageName: 'UPWIND_D1' },
    ]);
    // Its own store is the same one without `ORDERS` beside it.
    expect(entriesFor([added], { d1: 'ORDERS' })[0]).toStrictEqual({
      name: 'UPWIND_D1',
      type: 'd1',
      storageName: 'UPWIND_D1-named',
    });
  });

  it('never has two bindings read one store', () => {
    // On a first run the store named as the default is keeps its data: given to the first of the
    // list instead, `UPWIND_KV` and `SESSIONS` would both be the namespace `UPWIND_KV`.
    const entries = entriesFor([
      { name: 'SESSIONS', type: 'kv_namespace' },
      { name: 'UPWIND_KV', type: 'kv_namespace' },
    ]);
    const { env } = runtimeOptions('/project', {
      entries,
      objects: [],
      workflows: [],
      ai: {
        entries: [],
        dispose: async () => {
          // Nothing was started.
        },
      },
    }).workers[0]?.config as { env: Record<string, { id?: string; name?: string }> };

    expect(env['SESSIONS']).toStrictEqual({ type: 'kv', id: 'SESSIONS-upwind-local' });
    expect(env['UPWIND_KV']).toStrictEqual({ type: 'kv', id: 'UPWIND_KV-upwind-local' });
    expect(env['UPWIND_D1']).toStrictEqual({ type: 'd1', id: 'UPWIND_D1-upwind-local' });
    expect(env['UPWIND_R2']).toStrictEqual({ type: 'r2', name: 'UPWIND_R2-upwind-local' });
  });

  it('keeps the second database of a trial, unless the project has one of its name', () => {
    vi.stubEnv('UPWIND_TRIAL_TWO_D1', '1');

    expect(entriesFor([{ name: 'ORDERS', type: 'd1' }])).toStrictEqual([
      { name: 'ORDERS', type: 'd1', storageName: 'UPWIND_D1' },
      DEFAULTS[1],
      DEFAULTS[2],
      { name: 'UPWIND_D1_2', type: 'd1', storageName: 'UPWIND_D1_2' },
    ]);
    expect(
      entriesFor([
        { name: 'ORDERS', type: 'd1' },
        { name: 'UPWIND_D1_2', type: 'd1' },
      ]).filter((entry) => entry.type === 'd1'),
    ).toStrictEqual([
      { name: 'ORDERS', type: 'd1', storageName: 'UPWIND_D1' },
      { name: 'UPWIND_D1_2', type: 'd1' },
    ]);
  });

  it('moves a default aside for a store of another kind that has its name', () => {
    expect(entriesFor([{ name: 'UPWIND_KV', type: 'd1' }])).toStrictEqual([
      { name: 'UPWIND_KV', type: 'd1', storageName: 'UPWIND_D1' },
      { name: '__upwind_default_UPWIND_KV', type: 'kv_namespace', storageName: 'UPWIND_KV' },
      DEFAULTS[2],
    ]);
  });

  it('refuses a name that two things would be bound under', () => {
    const sessions = { name: 'SESSIONS', type: 'kv_namespace' } as const;

    expect(() => localEntries(['SESSIONS'], [], [], { named: [sessions] })).toThrow(
      'the store SESSIONS conflicts with another local resource',
    );
    expect(() => localEntries([], [], ['SESSIONS'], { named: [sessions] })).toThrow(
      /SESSIONS conflicts/u,
    );
    expect(() => entriesFor([sessions, { name: 'SESSIONS', type: 'd1' }])).toThrow(
      /SESSIONS conflicts/u,
    );
  });
});

describe('the stores a configuration names', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads deploy.storage, and of deploy.bindings the kinds a local runtime has', () => {
    expect(
      storesNamedIn({
        storage: { ORDERS: 'd1', SESSIONS: 'kv', UPLOADS: 'r2' },
        bindings: {
          HITS: { type: 'kv', id: '0f2ac74b498b48028cb68387c421e279' },
          ARCHIVE: { type: 'r2', bucket: 'archive' },
          LEDGER: { type: 'd1', id: '0a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d' },
          DB: { type: 'hyperdrive', id: 'f0e1d2c3b4a5968778695a4b3c2d1e0f' },
          IMAGES: { type: 'images' },
        },
      }),
    ).toStrictEqual([
      { name: 'ORDERS', type: 'd1' },
      { name: 'SESSIONS', type: 'kv_namespace' },
      { name: 'UPLOADS', type: 'r2_bucket' },
      { name: 'HITS', type: 'kv_namespace' },
      { name: 'ARCHIVE', type: 'r2_bucket' },
      { name: 'LEDGER', type: 'd1' },
    ]);
    expect(storesNamedIn({})).toStrictEqual([]);
  });

  it('leaves out a name that is taken, and says so', () => {
    const warnings = quietWarnings();
    const stores = bindableStores(
      [
        { name: 'ROOM', type: 'kv_namespace' },
        { name: 'SESSIONS', type: 'kv_namespace' },
        { name: 'SESSIONS', type: 'd1' },
      ],
      ['ROOM'],
    );

    expect(stores).toStrictEqual([{ name: 'SESSIONS', type: 'kv_namespace' }]);
    expect(warnings.said()).toStrictEqual([
      expect.stringContaining('the store ROOM is not bound in this run'),
      expect.stringContaining('the store SESSIONS is not bound in this run'),
    ]);
  });
});

describe('reading the stores of a project', () => {
  const projects: string[] = [];

  async function project(files: Readonly<Record<string, string>> = {}): Promise<string> {
    const dir = await mkdtemp(path.join(tmpdir(), 'upwind-named-stores-'));
    projects.push(dir);
    for (const [name, contents] of Object.entries(files)) {
      await writeFile(path.join(dir, name), contents);
    }
    return dir;
  }

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(projects.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('remembers which store holds the data of each default, beside that data', async () => {
    const dir = path.join(await project(), '.upwind');

    expect(rememberedStores(dir)).toStrictEqual({});

    rememberStores(dir, { d1: 'ORDERS', kv_namespace: 'SESSIONS' }, {});

    expect(rememberedStores(dir)).toStrictEqual({ d1: 'ORDERS', kv_namespace: 'SESSIONS' });
  });

  it('reads a record that is not one as none', async () => {
    const dir = await project({
      'kept-stores.json': '{"d1": 7, "kv_namespace": "SESSIONS", "queue": "JOBS"}',
    });

    expect(rememberedStores(dir)).toStrictEqual({ kv_namespace: 'SESSIONS' });

    await writeFile(path.join(dir, 'kept-stores.json'), 'not json');

    expect(rememberedStores(dir)).toStrictEqual({});

    await writeFile(path.join(dir, 'kept-stores.json'), 'null');

    expect(rememberedStores(dir)).toStrictEqual({});
  });

  it('writes nothing where the record already says it', async () => {
    const dir = await project({ 'kept-stores.json': 'as it was' });

    rememberStores(dir, { d1: 'ORDERS' }, { d1: 'ORDERS' });

    await expect(readFile(path.join(dir, 'kept-stores.json'), 'utf8')).resolves.toBe('as it was');
  });

  it('says that the record could not be written, and goes on', async () => {
    const warnings = quietWarnings();
    const dir = await project({ blocked: 'a file where the directory would be' });

    rememberStores(path.join(dir, 'blocked'), { d1: 'ORDERS' }, {});

    expect(warnings.said()).toStrictEqual([expect.stringContaining('could not be written')]);
  });

  it('loads nothing for a project with no configuration file', async () => {
    const reader = vi.fn<() => Promise<never>>();

    await expect(namedStores(await project(), reader)).resolves.toStrictEqual([]);
    expect(reader).not.toHaveBeenCalled();
  });

  it.each(UPWIND_CONFIG_FILES)('reads the stores of %s', async (file) => {
    const dir = await project({ [file]: '' });
    const read = vi.fn<(projectDir: string) => Promise<AdapterConfig>>(() =>
      Promise.resolve({ file, deploy: { storage: { SESSIONS: 'kv' } } }),
    );

    await expect(namedStores(dir, () => Promise.resolve(read))).resolves.toStrictEqual([
      { name: 'SESSIONS', type: 'kv_namespace' },
    ]);
    expect(read).toHaveBeenCalledExactlyOnceWith(dir);
  });

  it('names no store for a configuration with no deploy section', async () => {
    const dir = await project({ 'upwind.json': '{}' });

    await expect(namedStores(dir, () => Promise.resolve(readsNoDeploy))).resolves.toStrictEqual([]);
  });

  it('says that a configuration could not be read, and names none', async () => {
    const warnings = quietWarnings();
    const dir = await project({ 'upwind.config.ts': 'export default {' });
    const stores = await namedStores(dir, () =>
      Promise.reject(new Error('@stayingupwind/adapter is not installed')),
    );

    expect(stores).toStrictEqual([]);
    expect(warnings.said()).toStrictEqual([
      'upwind: upwind.config.ts could not be read, so this run binds the default stores and none under a name the file gives: @stayingupwind/adapter is not installed',
    ]);
  });

  /** A project that has this repository's adapter, as an installed project has its own. */
  async function projectWithAdapter(): Promise<string> {
    const dir = await project({ 'package.json': '{"name":"shop","private":true}' });
    await mkdir(path.join(dir, 'node_modules/@stayingupwind'), { recursive: true });
    await symlink(
      path.resolve(import.meta.dirname, '../../adapter'),
      path.join(dir, 'node_modules/@stayingupwind/adapter'),
      'dir',
    );
    return dir;
  }

  interface Namespace {
    readonly get: (key: string) => Promise<string | null>;
    readonly put: (key: string, value: string) => Promise<void>;
  }
  interface Database {
    readonly exec: (sql: string) => Promise<unknown>;
    readonly prepare: (sql: string) => { readonly first: <T>() => Promise<T | null> };
  }

  it('binds the stores of upwind.config.ts in a run, and the first keeps what the default held', async () => {
    const dir = await projectWithAdapter();

    // What a run left before the project named anything: the three defaults, written to. Made with
    // the runtime's own options and not by a run, because a process publishes its storage once
    // (`publish.ts`), and the run below is the one this test reads.
    const { Miniflare } = await import('miniflare');
    const before = new Miniflare(
      runtimeOptions(dir, {
        entries: localEntries([]),
        objects: [],
        ai: {
          entries: [],
          dispose: async () => {
            // Nothing was started.
          },
        },
        workflows: [],
      }),
    );
    try {
      await ((await before.getKVNamespace('UPWIND_KV')) as Namespace).put('greeting', 'hello');
      const database = (await before.getD1Database('UPWIND_D1')) as Database;
      await database.exec('create table items (name text)');
      await database.exec("insert into items values ('kept')");
    } finally {
      await before.dispose();
    }

    await writeFile(
      path.join(dir, 'upwind.config.ts'),
      [
        'export default {',
        '  deploy: {',
        "    storage: { SESSIONS: 'kv', ORDERS: 'd1' },",
        "    bindings: { HITS: { type: 'kv', id: '0f2ac74b498b48028cb68387c421e279' } },",
        '  },',
        '};',
        '',
      ].join('\n'),
    );
    const after = await startLocalResources(dir, { answersSignals: false });
    try {
      expect(
        Object.entries(published())
          .map(([name, { type }]) => `${name} ${type}`)
          .toSorted((a, b) => a.localeCompare(b)),
      ).toStrictEqual([
        'HITS kv_namespace',
        'ORDERS d1',
        'SESSIONS kv_namespace',
        'UPWIND_R2 r2_bucket',
      ]);

      // Written down for the runs after this one, which may find the list in another order.
      expect(rememberedStores(path.join(dir, '.upwind'))).toStrictEqual({
        d1: 'ORDERS',
        kv_namespace: 'SESSIONS',
      });

      const sessions = published()['SESSIONS']?.binding as Namespace;
      const hits = published()['HITS']?.binding as Namespace;

      await expect(sessions.get('greeting')).resolves.toBe('hello');
      await expect(hits.get('greeting')).resolves.toBeNull();

      await hits.put('greeting', 'another');

      await expect(sessions.get('greeting')).resolves.toBe('hello');
      await expect(
        (published()['ORDERS']?.binding as Database).prepare('select name from items').first(),
      ).resolves.toStrictEqual({ name: 'kept' });
    } finally {
      await after.dispose();
    }

    // A later run, whose configuration lists two more namespaces above `SESSIONS`, one of them named
    // as the default is. Read with the runtime's own options again, for the reason above.
    const listed = entriesFor(
      [
        { name: 'EARLIER', type: 'kv_namespace' },
        { name: 'UPWIND_KV', type: 'kv_namespace' },
        { name: 'SESSIONS', type: 'kv_namespace' },
        { name: 'HITS', type: 'kv_namespace' },
        { name: 'ORDERS', type: 'd1' },
      ],
      rememberedStores(path.join(dir, '.upwind')),
    );
    const later = new Miniflare(
      runtimeOptions(dir, {
        entries: listed,
        objects: [],
        ai: {
          entries: [],
          dispose: async () => {
            // Nothing was started.
          },
        },
        workflows: [],
      }),
    );
    try {
      const greeting = async (name: string): Promise<string | null> =>
        ((await later.getKVNamespace(name)) as Namespace).get('greeting');

      // By the order alone, `EARLIER` would have opened on what `SESSIONS` holds, and by its name
      // `UPWIND_KV` would.
      await expect(greeting('EARLIER')).resolves.toBeNull();
      await expect(greeting('UPWIND_KV')).resolves.toBeNull();
      await expect(greeting('SESSIONS')).resolves.toBe('hello');
      await expect(greeting('HITS')).resolves.toBe('another');
    } finally {
      await later.dispose();
    }
  }, 60_000);
});
