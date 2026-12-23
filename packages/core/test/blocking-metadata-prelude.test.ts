import { describe, expect, it } from 'vitest';

import { buildProjectManifest } from '../src/manifest/manifest.ts';
import type { ProjectManifest, RouteEntry } from '../src/manifest/schema.ts';
import {
  blockingMetadataReason,
  defersMetadata,
  judgesHtmlLimitedBotsPattern,
  NEXT_HTML_LIMITED_BOTS,
  passesOnEveryAgent,
} from '../src/request/blocking-metadata.ts';
import { NEXT_PRELUDE_METADATA_HEADER } from '../src/request/constants.ts';

/**
 * What a deployment that serves the agents `htmlLimitedBots` names the stored document
 * (`supportsHtmlLimitedBotPrerenders`, Next.js 16.5) reads to decide who is passed on: the mark of
 * a document that went out without its metadata, and whether the edge judges the list itself.
 */

const OBSERVED_AT = '2026-12-04T00:00:00.000Z';
const ENTRY: RouteEntry = {
  pathname: '/post',
  status: 200,
  shell: { sha256: 'a'.repeat(64), byteLength: 10, contentType: 'text/html', encoding: 'identity' },
  headers: { 'content-type': 'text/html; charset=utf-8' },
  cache: { entryId: 'ent_post', kind: 'app-page', delivery: 'resume' },
};
const MARKED = { ...ENTRY.headers, [NEXT_PRELUDE_METADATA_HEADER]: '0' };
/** Next.js's own list as 16.5 spells it (`HTML_LIMITED_BOT_UA_RE`, `html-bots.js`). */
const NEXT_16_5_LIST = NEXT_HTML_LIMITED_BOTS.replace(
  String.raw`[\w-]+-Google|Google-[\w-]+`,
  String.raw`[\w-]-Google|Google-[\w-]`,
);

function manifestOf(
  fields: { readonly htmlLimitedBots?: string; readonly htmlLimitedBotPrerenders?: boolean } = {},
): ProjectManifest {
  return buildProjectManifest({
    projectId: 's',
    runId: 'r',
    generatedAt: OBSERVED_AT,
    originHost: 'example.com',
    deployment: { assetSetHash: 'h', observedAt: OBSERVED_AT },
    routes: [ENTRY],
    app: { deploymentId: 'dpl_active', scriptName: 'app-1' },
    crawlersStreamed: true,
    ...fields,
  });
}

describe('the mark of a document that went out without its metadata', () => {
  it('is `x-next-prelude-metadata: 0`, and nothing else', () => {
    expect(defersMetadata(MARKED)).toBe(true);
    expect(defersMetadata(ENTRY.headers)).toBe(false);
    expect(defersMetadata({ [NEXT_PRELUDE_METADATA_HEADER]: '1' })).toBe(false);
    expect(defersMetadata({ [NEXT_PRELUDE_METADATA_HEADER]: '' })).toBe(false);
    expect(defersMetadata(undefined)).toBe(false);
  });

  /** A build's prerender records a header Next.js set twice as a list, which is no mark. */
  it('is read off a prerender’s headers as the bundle carries them', () => {
    expect(defersMetadata({ [NEXT_PRELUDE_METADATA_HEADER]: ['0'] })).toBe(false);
    expect(defersMetadata({ [NEXT_PRELUDE_METADATA_HEADER]: '0', link: ['<a>', '<b>'] })).toBe(
      true,
    );
  });
});

describe('a list the edge judges itself', () => {
  it.each([NEXT_HTML_LIMITED_BOTS, NEXT_16_5_LIST, ''])(
    'is Next.js’s own, in either spelling, or none (%s)',
    (pattern) => {
      expect(NEXT_16_5_LIST).not.toBe(NEXT_HTML_LIMITED_BOTS);
      expect(judgesHtmlLimitedBotsPattern(pattern)).toBe(true);
    },
  );

  it('is one of a shape the edge runs, simplified or as written', () => {
    expect(judgesHtmlLimitedBotsPattern('MyBot|OtherBot')).toBe(true);
    expect(judgesHtmlLimitedBotsPattern('.*(bot|crawler).*')).toBe(true);
    expect(judgesHtmlLimitedBotsPattern('.*')).toBe(true);
  });

  it('is not one that does not compile, backtracks without bound, or runs too long', () => {
    expect(judgesHtmlLimitedBotsPattern('(')).toBe(false);
    expect(judgesHtmlLimitedBotsPattern('(a+)+')).toBe(false);
    expect(judgesHtmlLimitedBotsPattern('\\w+\\w+\\w+!')).toBe(false);
    expect(judgesHtmlLimitedBotsPattern(`MyBot|${'x'.repeat(4096)}`)).toBe(false);
  });

  /**
   * The edge bounds a pattern by its characters, as it runs them: one of 4096 characters runs
   * whatever bytes they take. The bound in UTF-8 bytes the capability is declared under is the
   * adapter's (`servesBotsFromPrerenders`), and a list of the same characters is longer by it.
   */
  it('is bounded by its characters, not its bytes', () => {
    const plain = `MyBot|${'x'.repeat(4090)}`;
    const wide = `MyBot|${'é'.repeat(4090)}`;

    expect(plain).toHaveLength(4096);
    expect(wide).toHaveLength(4096);
    expect(new TextEncoder().encode(wide).byteLength).toBeGreaterThan(4096);
    expect(judgesHtmlLimitedBotsPattern(plain)).toBe(true);
    expect(judgesHtmlLimitedBotsPattern(wide)).toBe(true);
  });
});

describe('a manifest whose routes leave the list’s agents to the stored document', () => {
  const flagged = manifestOf({ htmlLimitedBotPrerenders: true });

  it('passes no navigation on for the list on its way in', () => {
    expect(blockingMetadataReason(ENTRY, 'Twitterbot/1.0', flagged)).toBeUndefined();
    expect(blockingMetadataReason(undefined, 'Twitterbot/1.0', flagged)).toBeUndefined();
    expect(blockingMetadataReason(ENTRY, 'Twitterbot/1.0', manifestOf())).toBe('bot');
  });

  /** Only a route whose build shell went out without its metadata is asked about at all. */
  it('passes every agent on only from a route whose shell went out without its metadata', () => {
    const everyAgent = manifestOf({ htmlLimitedBots: '.*', htmlLimitedBotPrerenders: true });
    const finished = { ...ENTRY, cache: { ...ENTRY.cache!, delivery: 'complete' as const } };

    expect(passesOnEveryAgent(ENTRY, everyAgent)).toBe(false);
    expect(passesOnEveryAgent({ ...ENTRY, headers: MARKED }, everyAgent)).toBe(true);
    expect(passesOnEveryAgent({ ...finished, headers: MARKED }, everyAgent)).toBe(true);
    expect(passesOnEveryAgent(finished, manifestOf({ htmlLimitedBots: '.*' }))).toBe(false);
    expect(passesOnEveryAgent(ENTRY, manifestOf({ htmlLimitedBots: '.*' }))).toBe(true);
  });
});
