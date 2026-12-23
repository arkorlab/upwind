import { sha256Hex } from '@stayingupwind/core/artifact';
import {
  deriveEntry,
  encodeGenerationPack,
  type GenerationPackHeader,
  kvGenerationKey,
  policyFromBuild,
} from '@stayingupwind/core/cache';
import type { ProjectManifest } from '@stayingupwind/core/manifest';
import { METADATA_WITHHELD_HEADER } from '@stayingupwind/core/paas';
import {
  EDGE_DEBUG_HEADER,
  NEXT_PRELUDE_METADATA_HEADER,
  NEXT_RESUME_HEADER,
  wantsBlockingMetadata,
} from '@stayingupwind/core/request';
import { encodeUtf8 } from '@stayingupwind/core/util';
import {
  DEFAULT_DELIVERY_POLICY,
  DEFAULT_RUNTIME_CACHE_SETTINGS,
} from '@stayingupwind/host/delivery';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createEdgeMemory } from '../src/memory/caches.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { htmlResponse, navigation, pprDocument, seedSite } from './helpers/site.ts';

/**
 * Next.js 16.5 leaves the list's user-agent condition out of an App Router page's prerender for a
 * deployment that serves the agents `htmlLimitedBots` names the stored document
 * (`supportsHtmlLimitedBotPrerenders`), and the manifest says so (`htmlLimitedBotPrerenders`). The
 * edge then serves such a visitor the document like anyone, and passes it on only where the
 * document it would serve went out without its metadata (`x-next-prelude-metadata: 0`) — the mark
 * read off the record the Function rendered, or off the route for the build's own shell and record.
 * The list is run of nothing else: `wantsBlockingMetadata` is spied on as the edge imports it.
 */

vi.mock(import('@stayingupwind/core/request'), async (original) => {
  const actual = await original();
  return { ...actual, wantsBlockingMetadata: vi.fn(actual.wantsBlockingMetadata) };
});

const BOT = 'Mozilla/5.0 (compatible; Twitterbot/1.0)';
const BROWSER = 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36';
const WHOLE = 'the page rendered whole';
const MARK = { [NEXT_PRELUDE_METADATA_HEADER]: '0' };
const NOW = Date.now();
const settings = {
  ...DEFAULT_RUNTIME_CACHE_SETTINGS,
  generations: 'on' as const,
  cacheApiMaxAgeMs: 0,
};

interface Served {
  readonly body: string;
  readonly debug: string | null;
  /** Whether each request the edge sent the application's Worker was a resume. */
  readonly dispatched: readonly boolean[];
  /** Whether each of them told the Worker the edge withheld the document (`METADATA_WITHHELD_HEADER`). */
  readonly told: readonly boolean[];
}

/**
 * How a navigation is made: to `path`, with `headers` beside its agent, under `concreteUpgrade`, as a
 * `GET` or for its headers alone (`HEAD`).
 */
interface Asked {
  readonly path?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly concreteUpgrade?: boolean;
  readonly method?: 'HEAD' | undefined;
}

/** What a navigation by `userAgent` is answered with, under `manifest`. */
async function serve(
  site: Awaited<ReturnType<typeof seedSite>>,
  manifest: ProjectManifest,
  userAgent: string,
  asked: Asked = {},
): Promise<Served> {
  const document = pprDocument();
  const dispatched: boolean[] = [];
  const told: boolean[] = [];
  const ctx = createExecutionContext();
  const request = navigation(asked.path ?? '/', {
    method: asked.method ?? 'GET',
    headers: { ...asked.headers, 'user-agent': userAgent },
  });
  const runtime = standaloneRuntime(env, {
    memory: createEdgeMemory(() => Date.now()),
    dispatchApp: (_script, handed) => {
      const resumed = handed.headers.has(NEXT_RESUME_HEADER);
      dispatched.push(resumed);
      told.push(handed.headers.has(METADATA_WITHHELD_HEADER));
      return Promise.resolve(htmlResponse(resumed ? document.suffix : WHOLE));
    },
  });
  const runtimeCache = { ...settings, concreteUpgrade: asked.concreteUpgrade === true };
  const response = await serveFromPointer(
    {
      request,
      url: new URL(request.url),
      env,
      ctx,
      runtime,
      host: standaloneHost(env),
      pointer: site.pointer,
      pointerMs: 0,
      privateDelivery: false,
      cspReportingPath: undefined,
    },
    {
      manifestLookup: Promise.resolve({ kind: 'found', value: manifest }),
      policyLookup: Promise.resolve({
        kind: 'found',
        source: 'exact',
        policy: { ...DEFAULT_DELIVERY_POLICY, runtimeCache },
      }),
    },
  );
  const body = await response.text();
  await waitOnExecutionContext(ctx);
  return { body, debug: response.headers.get(EDGE_DEBUG_HEADER), dispatched, told };
}

/** The site's one route, its build shell recorded with `headers` beside its own. */
async function siteWith(headers: Record<string, string>, flagged: boolean) {
  const site = await seedSite({ document: pprDocument() });
  const route = site.manifest.routes['/']!;
  const manifest: ProjectManifest = {
    ...site.manifest,
    ...(flagged && { htmlLimitedBotPrerenders: true as const }),
    routes: { '/': { ...route, headers: { ...route.headers, ...headers } } },
  };
  return { site, manifest };
}

const judged = vi.mocked(wantsBlockingMetadata);

describe("the build's shell, to the visitors the list names", () => {
  beforeEach(() => {
    judged.mockClear();
  });

  const document = pprDocument();
  const resumed = `${document.shellText}${document.suffixText}`;

  it('is served to them where it went out with its metadata, the list never run', async () => {
    const { site, manifest } = await siteWith({}, true);

    const bot = await serve(site, manifest, BOT);
    const browser = await serve(site, manifest, BROWSER);

    expect(bot).toStrictEqual({
      body: resumed,
      debug: bot.debug,
      dispatched: [true],
      told: [false],
    });
    expect(bot.debug).not.toMatch(/^passthrough/u);
    expect(browser.body).toBe(resumed);
    expect(judged).not.toHaveBeenCalled();
  });

  it('is withheld from them where it went out without, and handed on whole', async () => {
    const { site, manifest } = await siteWith(MARK, true);

    const bot = await serve(site, manifest, BOT);
    const browser = await serve(site, manifest, BROWSER);

    expect(bot).toStrictEqual({
      body: WHOLE,
      debug: 'passthrough;reason=bot',
      dispatched: [false],
      told: [true],
    });
    expect(browser.body).toBe(resumed);
    expect(browser.dispatched).toStrictEqual([true]);
    // Once each: the mark is read before the list is run.
    expect(judged).toHaveBeenCalledTimes(2);
  });

  /** A manifest without the field: every partially prerendered page is passed on, as before. */
  it('is withheld from them on every page where the manifest does not say otherwise', async () => {
    const { site, manifest } = await siteWith({}, false);

    const bot = await serve(site, manifest, BOT);

    expect(bot).toStrictEqual({
      body: WHOLE,
      debug: 'passthrough;reason=bot',
      dispatched: [false],
      told: [false],
    });
  });
});

const SCOPE = 'scope-deferred-metadata';
const ENTRY_ID = 'entry-deferred-metadata';
/** Longer ago than the records' expiry (`initialExpiration`, an hour). */
const EXPIRED_MS = 2 * 60 * 60 * 1000;

/** A record of `/`: the Function's own or the build's, with `headers`, resumed or complete. */
async function keep(
  scopeId: string,
  entryId: string,
  fields: {
    readonly source: 'build' | 'runtime';
    readonly headers: Record<string, string>;
    readonly complete?: boolean;
    readonly route?: string;
    readonly pathname?: string;
    /** Rendered past its expiry, which the edge regenerates in the foreground. */
    readonly expired?: boolean;
  },
): Promise<void> {
  const document = pprDocument();
  const complete = fields.complete === true;
  const renderedAt = fields.expired === true ? NOW - EXPIRED_MS : NOW;
  const html = complete ? encodeUtf8(document.shellText + document.suffixText) : document.shell;
  const postponed = complete ? undefined : encodeUtf8('the resume state');
  const header: GenerationPackHeader = {
    schemaVersion: 1,
    scopeId,
    entryId,
    generationId: `gen_${crypto.randomUUID()}`,
    seq: 1,
    revision: 1,
    source: fields.source,
    kind: 'app-page',
    route: fields.route ?? '/',
    pathname: fields.pathname ?? '/',
    cacheTimestamp: renderedAt,
    producedAt: renderedAt,
    policy: policyFromBuild({ initialRevalidate: 600, initialExpiration: 3600 }),
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', ...fields.headers },
    tags: [],
    htmlSha256: await sha256Hex(html),
    htmlLength: html.byteLength,
    postponedSha256: postponed === undefined ? null : await sha256Hex(postponed),
    postponedLength: postponed?.byteLength ?? 0,
    artifacts: [],
  };
  await env.CACHE_STATE.put(
    kvGenerationKey(scopeId, entryId),
    encodeGenerationPack(header, html, postponed),
  );
}

/** The site's one route served from its record, the route recorded with `headers`. */
async function cachedSiteWith(headers: Record<string, string>) {
  const { site, manifest } = await siteWith(headers, true);
  const scopeId = `${SCOPE}-${crypto.randomUUID()}`;
  const route = manifest.routes['/']!;
  const cached: ProjectManifest = {
    ...manifest,
    cache: { keySchemaVersion: 1, scopeId },
    routes: {
      '/': { ...route, cache: { entryId: ENTRY_ID, kind: 'app-page', delivery: 'resume' } },
    },
  };
  return { site, manifest: cached, scopeId };
}

describe("a record's document, to the visitors the list names", () => {
  it('is judged by its own headers where the Function rendered it', async () => {
    const marked = await cachedSiteWith({});
    await keep(marked.scopeId, ENTRY_ID, { source: 'runtime', headers: MARK });
    const unmarked = await cachedSiteWith(MARK);
    await keep(unmarked.scopeId, ENTRY_ID, { source: 'runtime', headers: {} });

    const withheld = await serve(marked.site, marked.manifest, BOT);
    const served = await serve(unmarked.site, unmarked.manifest, BOT);

    expect(withheld.debug).toBe('passthrough;reason=bot');
    expect(withheld.dispatched).toStrictEqual([false]);
    expect(served.debug).toMatch(/;cache=fresh;/u);
    expect(served.dispatched).toStrictEqual([true]);
  });

  /**
   * A host seeds the build's record through a filter that one from before the mark did not let it
   * through: the route's headers, of the same deploy as the manifest's field, say what it is.
   */
  it('is judged by the route’s headers where the build made it', async () => {
    const marked = await cachedSiteWith(MARK);
    await keep(marked.scopeId, ENTRY_ID, { source: 'build', headers: {} });
    const unmarked = await cachedSiteWith({});
    await keep(unmarked.scopeId, ENTRY_ID, { source: 'build', headers: MARK });

    const withheld = await serve(marked.site, marked.manifest, BOT);
    const served = await serve(unmarked.site, unmarked.manifest, BOT);

    expect(withheld.debug).toBe('passthrough;reason=bot');
    expect(served.debug).toMatch(/;cache=fresh;/u);
  });

  it('is withheld complete as resumed, and served complete to anyone else', async () => {
    const { site, manifest, scopeId } = await cachedSiteWith({});
    await keep(scopeId, ENTRY_ID, { source: 'runtime', headers: MARK, complete: true });

    const bot = await serve(site, manifest, BOT);
    const browser = await serve(site, manifest, BROWSER);

    expect(bot).toStrictEqual({
      body: WHOLE,
      debug: 'passthrough;reason=bot',
      dispatched: [false],
      told: [true],
    });
    expect(browser.debug).toMatch(/;cont=none;/u);
    expect(browser.dispatched).toStrictEqual([]);
  });
});

describe("a member's own record, to the visitors the list names", () => {
  const ROUTE = '/[slug]';
  const PATHNAME = '/member';

  beforeEach(() => {
    judged.mockClear();
  });

  /** A member's own record kept with `headers`, complete unless `resumed`, asked for as `asked`. */
  async function member(
    flagged: boolean,
    headers: Record<string, string>,
    how: { readonly resumed?: boolean; readonly agent?: string; readonly method?: 'HEAD' } = {},
  ) {
    const site = await seedSite({
      document: pprDocument(),
      pathname: '/unrelated',
      dynamicRoutes: [{ sourceRegex: '^/member$', members: { route: ROUTE, kind: 'app-page' } }],
    });
    const scopeId = `${SCOPE}-member-${crypto.randomUUID()}`;
    const { entryId } = await deriveEntry(scopeId, {
      kind: 'app-page',
      route: ROUTE,
      pathname: PATHNAME,
    });
    await keep(scopeId, entryId, {
      source: 'runtime',
      headers,
      complete: how.resumed !== true,
      route: ROUTE,
      pathname: PATHNAME,
    });
    const manifest: ProjectManifest = {
      ...site.manifest,
      ...(flagged && { htmlLimitedBotPrerenders: true as const }),
      cache: { keySchemaVersion: 1, scopeId },
    };
    return serve(site, manifest, how.agent ?? BOT, { path: PATHNAME, method: how.method });
  }

  it('is served to them where it went out with its metadata', async () => {
    const served = await member(true, {});

    expect(served.debug).toMatch(/;member=1/u);
    expect(served.dispatched).toStrictEqual([]);
    expect(judged).not.toHaveBeenCalled();
  });

  it('is withheld from them where it went out without', async () => {
    const withheld = await member(true, MARK);

    expect(withheld).toStrictEqual({
      body: WHOLE,
      debug: 'passthrough;reason=bot',
      dispatched: [false],
      told: [true],
    });
  });

  /** A manifest without the field passes them on as they come in, as before, record or none. */
  it('is not read for them where the manifest does not say otherwise', async () => {
    const withheld = await member(false, {});

    expect(withheld).toStrictEqual({
      body: WHOLE,
      debug: 'passthrough;reason=bot',
      dispatched: [false],
      told: [false],
    });
  });

  /** Asked for its headers alone, resumed: the Function answers, told as the `GET`'s would be. */
  it('is withheld from them asked for with HEAD, and from no one else', async () => {
    const resumed = { resumed: true, method: 'HEAD' } as const;

    const bot = await member(true, MARK, resumed);
    const browser = await member(true, MARK, { ...resumed, agent: BROWSER });

    expect(bot).toMatchObject({
      debug: 'passthrough;reason=head-resumed',
      dispatched: [false],
      told: [true],
    });
    expect(browser).toMatchObject({ debug: 'passthrough;reason=head-resumed', told: [false] });
  });
});

const MEMBER_CLASS = '/[slug]';
const MEMBER = '/post';
const UPGRADED = { path: MEMBER, concreteUpgrade: true };

/**
 * A class the build made a shell of, which went out with its metadata, and its member `/post`'s own
 * record beside it, which went out without (`runtimeCache.concreteUpgrade`): resumed, or `expired`.
 */
async function upgradedMember(fields: { readonly expired?: boolean }) {
  const site = await seedSite({
    document: pprDocument(),
    pathname: MEMBER_CLASS,
    dynamicRoutes: [{ sourceRegex: '^/(?<nxtPslug>[^/]+?)(?:/)?$', route: MEMBER_CLASS }],
  });
  const scopeId = `${SCOPE}-upgrade-${crypto.randomUUID()}`;
  const member = { kind: 'app-page' as const, route: MEMBER_CLASS, pathname: MEMBER };
  const { entryId } = await deriveEntry(scopeId, member);
  await keep(scopeId, entryId, {
    source: 'runtime',
    headers: MARK,
    route: MEMBER_CLASS,
    pathname: MEMBER,
    expired: fields.expired === true,
  });
  const shell = site.manifest.routes[MEMBER_CLASS]!;
  const manifest: ProjectManifest = {
    ...site.manifest,
    htmlLimitedBotPrerenders: true,
    cache: { keySchemaVersion: 1, scopeId },
    routes: {
      [MEMBER_CLASS]: {
        ...shell,
        cache: { entryId: ENTRY_ID, kind: 'app-page', delivery: 'resume' },
      },
    },
  };
  return { site, manifest };
}

/**
 * What the Function is told is the edge's alone to say: a client's own claim that the edge withheld
 * a document goes nowhere, on a request handed on whole or resumed.
 */
describe('the Function told the edge withheld a document', () => {
  const forged = { headers: { [METADATA_WITHHELD_HEADER]: '1' } };

  it('is never told so by a client', async () => {
    const off = await siteWith({}, false);
    const on = await siteWith({}, true);

    const handed = await serve(off.site, off.manifest, BOT, forged);
    const resumed = await serve(on.site, on.manifest, BROWSER, forged);

    expect(handed).toMatchObject({ debug: 'passthrough;reason=bot', told: [false] });
    expect(resumed).toMatchObject({ dispatched: [true], told: [false] });
  });

  /**
   * The case a Function cannot see for itself: the edge serves a member its own record beside the
   * class's shell (`runtimeCache.concreteUpgrade`), where the Function answers the member from the
   * class's. The record went out without its metadata and the shell with it, so only the edge knows
   * to withhold the document, and it says so.
   */
  it('is told so of a member’s own record the Function would not select', async () => {
    const { site, manifest } = await upgradedMember({});

    const bot = await serve(site, manifest, BOT, UPGRADED);
    const browser = await serve(site, manifest, BROWSER, UPGRADED);

    expect(bot).toStrictEqual({
      body: WHOLE,
      debug: 'passthrough;reason=bot',
      dispatched: [false],
      told: [true],
    });
    expect(browser.debug).toMatch(/;member=1/u);
    expect(browser.told).toStrictEqual([false]);
  });
});

/**
 * A `HEAD` of a document a resume completes is the Function's (`head-resumed`): it is told what the
 * `GET` would tell it, so that it answers the `HEAD` with the render it gives the `GET` — the page
 * whole, where the edge withholds the record it selected — rather than from the record it would
 * select itself. The list is run of a `HEAD` only where it is of a `GET`: of a record that went out
 * without its metadata, on a manifest with the field. Nothing is told of a record the `GET` is not
 * judged by: a partial fallback's, whose `GET` may be answered from the member's completion, nor
 * one past its expiry (`head-expired`), whose `GET` is the render that replaces it.
 */
describe('a HEAD the Function answers, of a document withheld from the visitors the list names', () => {
  const HEAD = { method: 'HEAD' } as const;

  beforeEach(() => {
    judged.mockClear();
  });

  it('tells it so of the build’s shell, as their GET does', async () => {
    const { site, manifest } = await siteWith(MARK, true);

    const bot = await serve(site, manifest, BOT, HEAD);
    const browser = await serve(site, manifest, BROWSER, HEAD);

    expect(bot).toMatchObject({
      debug: 'passthrough;reason=head-resumed',
      dispatched: [false],
      told: [true],
    });
    expect(browser).toMatchObject({
      debug: 'passthrough;reason=head-resumed',
      dispatched: [false],
      told: [false],
    });
    // Once each, as of a `GET`: the mark is read before the list is run.
    expect(judged).toHaveBeenCalledTimes(2);
  });

  it('tells it nothing of one that went out with its metadata, the list never run', async () => {
    const { site, manifest } = await siteWith({}, true);

    const bot = await serve(site, manifest, BOT, HEAD);

    expect(bot).toMatchObject({ debug: 'passthrough;reason=head-resumed', told: [false] });
    expect(judged).not.toHaveBeenCalled();
  });

  /** A manifest without the field: a bot is passed on on its way in, anyone else as before. */
  it('tells it nothing where the manifest does not say otherwise, the list never run', async () => {
    const { site, manifest } = await siteWith(MARK, false);

    const bot = await serve(site, manifest, BOT, HEAD);
    const browser = await serve(site, manifest, BROWSER, HEAD);

    expect(bot).toMatchObject({ debug: 'passthrough;reason=bot', told: [false] });
    expect(browser).toMatchObject({ debug: 'passthrough;reason=head-resumed', told: [false] });
    expect(judged).not.toHaveBeenCalled();
  });

  /**
   * The finding's case: the member's own record went out without its metadata and the class's
   * shell with it. Answered from the class's shell, the `HEAD` said other than the `GET`, which the
   * Function renders whole.
   */
  it('tells it so of a member’s own record the Function would not select', async () => {
    const { site, manifest } = await upgradedMember({});
    const head = { ...UPGRADED, ...HEAD };

    const bot = await serve(site, manifest, BOT, head);
    const get = await serve(site, manifest, BOT, UPGRADED);
    const browser = await serve(site, manifest, BROWSER, head);

    expect(bot).toMatchObject({
      debug: 'passthrough;reason=head-resumed',
      dispatched: [false],
      told: [true],
    });
    expect(get).toMatchObject({ debug: 'passthrough;reason=bot', told: [true] });
    expect(browser).toMatchObject({
      debug: 'passthrough;reason=head-resumed',
      dispatched: [false],
      told: [false],
    });
  });

  /**
   * A partial fallback's `GET` is answered from the member's completed shell where the isolate
   * holds one (`composePartialFallback`), which a `HEAD` does not look for: the Function selects the
   * completion or the fallback as that `GET` does, and judges the one it selects. Here none is held,
   * and the `GET` is judged by the fallback.
   */
  it('tells it nothing of a partial fallback, whose GET may be answered from its completion', async () => {
    const site = await seedSite({
      document: pprDocument(),
      pathname: MEMBER_CLASS,
      dynamicRoutes: [{ sourceRegex: '^/(?<nxtPslug>[^/]+?)(?:/)?$', route: MEMBER_CLASS }],
    });
    const fallback = site.manifest.routes[MEMBER_CLASS]!;
    const manifest: ProjectManifest = {
      ...site.manifest,
      htmlLimitedBotPrerenders: true,
      routes: {
        [MEMBER_CLASS]: {
          ...fallback,
          headers: { ...fallback.headers, ...MARK },
          partialFallback: { route: MEMBER_CLASS },
        },
      },
    };

    const head = await serve(site, manifest, BOT, { path: MEMBER, ...HEAD });
    const get = await serve(site, manifest, BOT, { path: MEMBER });

    expect(head).toMatchObject({
      debug: 'passthrough;reason=head-resumed',
      dispatched: [false],
      told: [false],
    });
    expect(get).toMatchObject({ debug: 'passthrough;reason=bot', told: [true] });
    // The `GET`'s alone: the `HEAD` runs no list.
    expect(judged).toHaveBeenCalledTimes(1);
  });

  /**
   * A record past its expiry is served no one: its `GET` is the render that replaces it, told
   * nothing, which the Function judges itself (`answerFromRender`) — and so is its `HEAD`, a
   * member's own beside its class's shell or the route's.
   */
  it('tells it nothing of a record past its expiry, the list never run', async () => {
    const member = await upgradedMember({ expired: true });
    const route = await cachedSiteWith(MARK);
    await keep(route.scopeId, ENTRY_ID, { source: 'runtime', headers: MARK, expired: true });

    const ofMember = await serve(member.site, member.manifest, BOT, { ...UPGRADED, ...HEAD });
    const ofRoute = await serve(route.site, route.manifest, BOT, HEAD);

    expect(ofMember).toMatchObject({
      debug: 'passthrough;reason=head-expired',
      dispatched: [false],
      told: [false],
    });
    expect(ofRoute).toMatchObject({ debug: 'passthrough;reason=head-expired', told: [false] });
    expect(judged).not.toHaveBeenCalled();
  });
});
