import { afterEach, describe, expect, it, vi } from 'vitest';

import { fullScope, type FullScope } from './support/full-scope.ts';

const FULL = 'quota_exceeded';
const PUBLISHED = 'published';
const MINUTE_MS = 60_000;
const MINUTES_PER_DAY = 1440;
/** Past the time a blob let go of to make room is kept for the readers of its record. */
const LATER_MS = 180_000;
/** Longer than a scope takes to withdraw a hundred entries, on a machine with much else to do. */
const SETTLED_WITHIN_MS = 10_000;

function servedAt(scope: FullScope, pathnames: readonly string[]) {
  return Promise.all(pathnames.map((pathname) => scope.served(pathname)));
}

/** A page nobody has asked for before finds the scope full, and the object's alarm comes for it. */
async function refuseOne(scope: FullScope, pathname = '/asked-for'): Promise<void> {
  await expect(scope.render(pathname, pathname)).resolves.toBe(FULL);

  await scope.tick();
}

/** A scope that keeps the last generation another replaced, and nothing of those before, for long. */
const FORGETFUL = {
  retainNoncurrentGenerations: 0,
  retainNoncurrentUnrecordedMs: MINUTE_MS,
  retainHistoryUnrecordedMs: MINUTE_MS,
};

/** Retention comes twice: for the bytes of what was replaced, and then for the word of it. */
async function forgetHistory(scope: FullScope): Promise<void> {
  const now = Date.now();
  await scope.stub.tick(now + LATER_MS, { retention: true });
  await scope.stub.tick(now + 2 * LATER_MS, { retention: true });
}

/** The pages whose first generation is still written down, by path. */
function firstGenerations(sql: SqlStorage): string[] {
  return pathnamesOf(sql, `g.seq = 1`);
}

/** Those the build made it of. */
function buildGenerations(sql: SqlStorage): string[] {
  return pathnamesOf(sql, `g.seq = 1 AND g.source = 'build'`);
}

function pathnamesOf(sql: SqlStorage, where: string): string[] {
  return Array.from(
    sql.exec<{ pathname: string }>(
      `SELECT e.pathname FROM entries e JOIN generations g ON g.entry_id = e.entry_id
       WHERE ${where} ORDER BY e.pathname`,
    ),
    ({ pathname }) => pathname,
  );
}

const PAGE_BYTES = 40;

/** The html of a page of `PAGE_BYTES`. */
function sized(name: string): string {
  return name.padEnd(PAGE_BYTES, '.');
}

describe('a full scope', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('that holds as many entries as it may', () => {
    it('soon has a place for a page nobody had asked for, without being asked to', async () => {
      const scope = await fullScope({ entriesPerScope: 2 });
      await scope.render('/first', 'first');
      await scope.render('/second', 'second');

      await expect(scope.render('/asked-for', 'asked for')).resolves.toBe(FULL);

      // The object's own alarm: nothing here runs it.
      await vi.waitFor(async () => {
        await expect(scope.render('/asked-for', 'asked for')).resolves.toBe(PUBLISHED);
      });

      await expect(scope.served('/asked-for')).resolves.toBe('asked for');
    });

    it('lets go of the page written the longest ago: record, row and bytes', async () => {
      const scope = await fullScope({ entriesPerScope: 3 });
      await scope.seedPage('/');
      await scope.render('/old', 'old');
      await scope.render('/recent', 'recent');
      await refuseOne(scope);

      await expect(servedAt(scope, ['/', '/old', '/recent'])).resolves.toStrictEqual([
        `the build's /`,
        undefined,
        'recent',
      ]);
      await expect(scope.held()).resolves.toMatchObject({
        entries: 2,
        rows: 2,
        bytes: 'recent'.length,
        blobs: 'recent'.length,
      });
      // A reader may hold the record of the page a moment longer, and ask for what it names.
      await expect(scope.stored('old')).resolves.toBe(true);

      await scope.tick(Date.now() + LATER_MS);

      await expect(scope.stored('old')).resolves.toBe(false);
      await expect(scope.stored('recent')).resolves.toBe(true);
      await expect(scope.held()).resolves.toMatchObject({ waiting: 0 });
    });

    it.each(['1', null])(
      'keeps every page the build made, whatever a host says of its prerender: %j',
      async (group) => {
        const scope = await fullScope({ entriesPerScope: 2 });
        await scope.seedPage('/', group);
        await scope.seedPage('/about', group);
        await scope.render('/about', 'about, regenerated');
        await refuseOne(scope);

        await expect(servedAt(scope, ['/', '/about'])).resolves.toStrictEqual([
          `the build's /`,
          'about, regenerated',
        ]);
        await expect(scope.render('/asked-for', 'asked for')).resolves.toBe(FULL);
      },
    );

    it.each(['1', null])(
      'keeps a page of the build’s once nothing holds the build’s own generation of it: %j',
      async (group) => {
        const scope = await fullScope({ entriesPerScope: 2, ...FORGETFUL });
        await scope.seedPage('/', group);
        await scope.seedPage('/about', group);
        await scope.render('/about', 'about, regenerated');
        await scope.render('/about', 'about, once more');
        await forgetHistory(scope);

        await expect(scope.sql(buildGenerations)).resolves.toStrictEqual(['/']);

        await refuseOne(scope);

        await expect(servedAt(scope, ['/', '/about'])).resolves.toStrictEqual([
          `the build's /`,
          'about, once more',
        ]);
      },
    );

    it.each(['1', null])(
      'keeps a page of the build’s that a request made before the seed came to it: %j',
      async (group) => {
        const scope = await fullScope({ entriesPerScope: 2 });
        await scope.render('/about', 'about, rendered');
        await scope.render('/made', 'made');
        await scope.seedPage('/about', group);
        await refuseOne(scope);

        await expect(servedAt(scope, ['/about', '/made'])).resolves.toStrictEqual([
          'about, rendered',
          undefined,
        ]);
      },
    );

    it('lets go of a page a request made whose first generation nothing holds any more', async () => {
      const scope = await fullScope({ entriesPerScope: 2, ...FORGETFUL });
      for (const html of ['old', 'old, again', 'old, once more']) {
        await scope.render('/old', html);
      }
      await scope.render('/recent', 'recent');
      await forgetHistory(scope);

      await expect(scope.sql(firstGenerations)).resolves.toStrictEqual(['/recent']);

      await refuseOne(scope);

      await expect(servedAt(scope, ['/old', '/recent'])).resolves.toStrictEqual([
        undefined,
        'recent',
      ]);
    });

    it('lets go of a page past its expire before one written longer ago', async () => {
      const scope = await fullScope({ entriesPerScope: 2 });
      await scope.render('/lasting', 'lasting');
      await scope.render('/expired', 'expired', { made: Date.now() - MINUTE_MS, expire: 1 });
      await refuseOne(scope);

      await expect(servedAt(scope, ['/lasting', '/expired'])).resolves.toStrictEqual([
        'lasting',
        undefined,
      ]);
    });

    it('lets go of what an immediate invalidation condemned, as many as there are', async () => {
      const scope = await fullScope({ entriesPerScope: 3 });
      await scope.render('/lasting', 'lasting');
      await scope.render('/a', 'a', { tag: 'posts' });
      await scope.render('/b', 'b', { tag: 'posts' });
      await scope.expireTag('posts');
      await refuseOne(scope);

      await expect(servedAt(scope, ['/lasting', '/a', '/b'])).resolves.toStrictEqual([
        'lasting',
        undefined,
        undefined,
      ]);
    });

    it('keeps a page whose renders fail for the readers it has, and one being rendered', async () => {
      const scope = await fullScope({ entriesPerScope: 3 });
      const pages = ['/failing', '/rendering', '/recent'];
      for (const page of pages) {
        await scope.render(page, page, { made: Date.now() - MINUTE_MS, expire: 1 });
      }

      await expect(scope.begin('/failing', 'failed')).resolves.toBe('leased');
      await expect(scope.begin('/rendering')).resolves.toBe('leased');

      await refuseOne(scope);

      await expect(servedAt(scope, pages)).resolves.toStrictEqual([
        '/failing',
        '/rendering',
        undefined,
      ]);
    });

    it('takes the place of a render that came to nothing before that of any page', async () => {
      const scope = await fullScope({ entriesPerScope: 2 });
      await scope.render('/kept', 'kept');
      await scope.begin('/came-to-nothing', 'failed');
      await scope.sql((sql) => {
        sql.exec(
          `UPDATE entries SET updated_at = updated_at - ? WHERE publication = 'none'`,
          400_000,
        );
      });
      await refuseOne(scope);

      await expect(scope.served('/kept')).resolves.toBe('kept');
      await expect(scope.render('/asked-for', 'asked for')).resolves.toBe(PUBLISHED);
    });

    it('has a place past its ceiling for a page it let go of, and none for a new one', async () => {
      const scope = await fullScope({ entriesPerScope: 16 });
      for (let page = 0; page < 16; page += 1) {
        await scope.render(`/${page}`, `page ${page}`);
      }
      await refuseOne(scope);

      await expect(scope.served('/0')).resolves.toBeUndefined();
      await expect(scope.render('/asked-for', 'asked for')).resolves.toBe(PUBLISHED);
      await expect(scope.render('/another', 'another')).resolves.toBe(FULL);
      await expect(scope.render('/0', 'page 0, again')).resolves.toBe(PUBLISHED);
      await expect(scope.held()).resolves.toMatchObject({ entries: 17, rows: 17 });
      await expect(scope.render('/another', 'another')).resolves.toBe(FULL);
    });

    it('lets go of what is still good no faster than would take a day for all of it', async () => {
      const scope = await fullScope({ entriesPerScope: 3 });
      for (const page of ['/a', '/b', '/c']) {
        await scope.render(page, page);
      }
      await refuseOne(scope, '/d');

      await expect(scope.render('/d', 'd')).resolves.toBe(PUBLISHED);

      await refuseOne(scope, '/e');

      await expect(servedAt(scope, ['/a', '/b', '/c'])).resolves.toStrictEqual([
        undefined,
        '/b',
        '/c',
      ]);

      await scope.tick(Date.now() + MINUTE_MS);

      await expect(servedAt(scope, ['/b', '/c'])).resolves.toStrictEqual([undefined, '/c']);
    });

    it('lets go of a second batch within the minute where a minute’s part is more than one', async () => {
      // Six hundred entries a minute, of which a run lets go of a hundred: ten seconds' worth.
      const scope = await fullScope({ entriesPerScope: 100, turnoverMs: MINUTE_MS / 6 });
      const pages = Array.from({ length: 100 }, (_, page) => `/${page}`);
      await Promise.all(pages.map((page) => scope.render(page, page)));
      const started = Date.now();
      await refuseOne(scope);
      const next = await scope.sql((sql) => {
        const [row] = sql
          .exec<{ value: string }>(`SELECT value FROM meta WHERE key = 'room_not_before'`)
          .toArray();
        return row?.value;
      });

      // The settle that withdraws them gives way to the next that waits, which the object's own alarm
      // may have asked for: the tick then ends before the last of them are gone.
      await vi.waitFor(
        async () => {
          await expect(scope.held()).resolves.toMatchObject({ entries: 0 });
        },
        { timeout: SETTLED_WITHIN_MS },
      );

      expect(Number(next) - started).toBeGreaterThanOrEqual(MINUTE_MS / 6);
      expect(Number(next) - started).toBeLessThan(MINUTE_MS / 2);
    });

    it('says so in the log, with what it let go of', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {
        // Asserted below.
      });
      const scope = await fullScope({ entriesPerScope: 1 });
      await scope.render('/old', 'old');
      await refuseOne(scope);

      const said = warn.mock.calls.map(([line]) => JSON.parse(String(line)) as unknown);

      expect(said).toStrictEqual([
        expect.objectContaining({
          msg: 'the scope is full',
          entriesPerScope: 1,
          unusedEntries: 0,
          expiredEntries: 0,
          oldestEntries: 1,
          freedBytes: 'old'.length,
        }),
      ]);
    });

    it('makes room for data values too, out of whichever holds more', async () => {
      const scope = await fullScope({ entriesPerScope: 4 });
      await scope.write('oldest', 'a value');
      for (const page of ['/a', '/b', '/c']) {
        await scope.render(page, page);
      }

      await expect(scope.write('new', 'a value')).resolves.toBe(FULL);

      await scope.tick();

      await expect(scope.write('new', 'a value')).resolves.toBe(PUBLISHED);
      await expect(scope.kept('oldest')).resolves.toBe(true);
      await expect(servedAt(scope, ['/a', '/b', '/c'])).resolves.toStrictEqual([
        undefined,
        '/b',
        '/c',
      ]);
    });
  });

  describe('that holds as many bytes as it may', () => {
    it('regenerates the pages it holds, several at once, each in the place of the last', async () => {
      const scope = await fullScope({ bodyBytesPerScope: 2 * PAGE_BYTES });
      await scope.render('/a', sized('a'));
      await scope.render('/b', sized('b'));

      const [a2, b2] = [sized('a2'), sized('b2')];

      await expect(
        Promise.all([scope.render('/a', a2), scope.render('/b', b2)]),
      ).resolves.toStrictEqual([PUBLISHED, PUBLISHED]);
      await expect(scope.held()).resolves.toMatchObject({
        bytes: 2 * PAGE_BYTES,
        blobs: 2 * PAGE_BYTES,
      });
      await expect(servedAt(scope, ['/a', '/b'])).resolves.toStrictEqual([a2, b2]);
      await expect(scope.stored(sized('a'))).resolves.toBe(true);

      await scope.tick(Date.now() + LATER_MS);

      await expect(scope.stored(sized('a'))).resolves.toBe(false);
      await expect(scope.stored(sized('a2'))).resolves.toBe(true);
    });

    it('writes a data value again in the place of the last', async () => {
      const scope = await fullScope({ bodyBytesPerScope: PAGE_BYTES });
      await scope.write('key', sized('one'));

      await expect(scope.write('key', sized('two'))).resolves.toBe(PUBLISHED);
      await expect(scope.held()).resolves.toMatchObject({ bytes: PAGE_BYTES, blobs: PAGE_BYTES });
    });

    it('refuses a regeneration what it would add past the ceiling', async () => {
      const scope = await fullScope({ bodyBytesPerScope: 2 * PAGE_BYTES });
      await scope.render('/a', sized('a'));
      await scope.render('/b', sized('b'));

      await expect(scope.render('/a', sized('a2').repeat(2))).resolves.toBe(FULL);
      await expect(scope.served('/a')).resolves.toBe(sized('a'));
    });

    it('gives up the generations others replaced before any page', async () => {
      const scope = await fullScope({ bodyBytesPerScope: 3 * PAGE_BYTES });
      await scope.render('/a', sized('a'));
      await scope.render('/a', sized('a2'));
      await scope.render('/b', sized('b'));

      await expect(scope.render('/asked-for', sized('asked for'))).resolves.toBe(FULL);

      await scope.tick();

      await expect(scope.render('/asked-for', sized('asked for'))).resolves.toBe(PUBLISHED);
      await expect(servedAt(scope, ['/a', '/b'])).resolves.toStrictEqual([sized('a2'), sized('b')]);
    });

    it('lets go of the oldest page for one nobody had asked for', async () => {
      const scope = await fullScope({ bodyBytesPerScope: 2 * PAGE_BYTES });
      await scope.render('/a', sized('a'));
      await scope.render('/b', sized('b'));

      await expect(scope.render('/asked-for', sized('asked for'))).resolves.toBe(FULL);

      await scope.tick();

      await expect(scope.render('/asked-for', sized('asked for'))).resolves.toBe(PUBLISHED);
      await expect(servedAt(scope, ['/a', '/b'])).resolves.toStrictEqual([undefined, sized('b')]);
    });
  });

  describe('asked for a page larger than a minute’s part of what it holds', () => {
    it('has its place at once, and the next waits as long as it took of a day', async () => {
      // Ten bytes a minute: four minutes for a page.
      const scope = await fullScope({ bodyBytesPerScope: 10 * MINUTES_PER_DAY });
      await scope.sql((sql) => {
        sql.exec('UPDATE scope SET body_bytes = ?', 10 * MINUTES_PER_DAY - 2 * PAGE_BYTES);
      });
      await scope.render('/a', sized('a'));
      await scope.render('/b', sized('b'));
      const started = Date.now();

      await expect(scope.render('/c', sized('c'))).resolves.toBe(FULL);

      await scope.tick();

      await expect(scope.render('/c', sized('c'))).resolves.toBe(PUBLISHED);
      await expect(scope.render('/d', sized('d'))).resolves.toBe(FULL);

      await scope.tick(started + 3 * MINUTE_MS);

      await expect(servedAt(scope, ['/a', '/b'])).resolves.toStrictEqual([undefined, sized('b')]);

      await scope.tick(started + 5 * MINUTE_MS);

      await expect(servedAt(scope, ['/b', '/c'])).resolves.toStrictEqual([undefined, sized('c')]);
    });
  });

  describe('that has started as many renders this minute as it may', () => {
    it('counts the first renders of new paths apart from the regenerations of what it holds', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
      const scope = await fullScope({ attemptsPerMinute: 2 });
      await scope.seedPage('/');
      await scope.render('/a', 'a');
      await scope.render('/made-up', 'made up');

      await expect(scope.render('/made-up-too', 'made up too')).resolves.toBe(FULL);
      await expect(scope.render('/', 'home, again')).resolves.toBe(PUBLISHED);
      await expect(scope.render('/a', 'a, again')).resolves.toBe(PUBLISHED);
      await expect(scope.render('/a', 'a, once more')).resolves.toBe(FULL);

      vi.setSystemTime(Date.now() + MINUTE_MS);

      await expect(scope.render('/made-up-too', 'made up too')).resolves.toBe(PUBLISHED);
      await expect(scope.render('/a', 'a, once more')).resolves.toBe(PUBLISHED);
    });
  });
});
