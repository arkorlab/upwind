import { probeHydration } from './browser.ts';
/** Which probes each fixture is held to, and one call that runs them in order. */
import {
  probeCacheComponents,
  probeShellFirst,
  probeShellPrerendered,
  probeStreaming,
  TAG_PROBES,
} from './cache-components.ts';
import { probeCookiePage, probeOgImage, probeStaticPage } from './core.ts';
import type { FeatureResult, ProbeContext } from './feature.ts';
import { probeAssets, probeSourceEdit } from './shared.ts';

type Probe = (context: ProbeContext) => Promise<FeatureResult>;

export type FixtureName = 'core' | 'cache-components';

export const FIXTURES: readonly FixtureName[] = ['core', 'cache-components'];

/**
 * In order. Every one of these only reads. `CHANGING_PROBES` come after them, and after the browser,
 * because they replace what the build prerendered: a build that left an old shell in place would be
 * seen only after the new code had made it again, and a page that breaks once its tag is
 * revalidated would fail the checks on its assets and its hydration too.
 */
const PROBES: Readonly<Record<FixtureName, readonly Probe[]>> = {
  core: [probeStaticPage, probeCookiePage, probeOgImage, probeAssets, probeSourceEdit],
  'cache-components': [
    probeSourceEdit,
    probeShellFirst,
    probeShellPrerendered,
    probeStreaming,
    probeCacheComponents,
    probeAssets,
  ],
};

const CHANGING_PROBES: Readonly<Record<FixtureName, readonly Probe[]>> = {
  core: [],
  'cache-components': TAG_PROBES,
};

/** The features the comparison is about, as opposed to the harness's own integrity checks. */
export const FEATURES: Readonly<Record<FixtureName, readonly string[]>> = {
  core: ['static-page', 'cookie-page', 'og-image'],
  'cache-components': [
    'shell-first',
    'shell-prerendered',
    'streaming',
    'cache-components',
    'tag-stale-runtime',
    'tag-expire-runtime',
    'tag-stale-shell',
    'tag-expire-shell',
  ],
};

/** What runs before 2026-12-29 recorded in their place, for the tables of those runs. */
export const FORMER_FEATURES: Readonly<Record<FixtureName, readonly string[]>> = {
  core: [],
  'cache-components': ['static-shell-first', 'tag-revalidation'],
};

export interface ProbeReport {
  readonly fixture: FixtureName;
  readonly ok: boolean;
  readonly features: readonly FeatureResult[];
}

export async function runProbes(fixture: FixtureName, context: ProbeContext): Promise<ProbeReport> {
  const features: FeatureResult[] = [];
  for (const probe of PROBES[fixture]) {
    features.push(await probe(context));
  }
  if (context.browser) {
    features.push(await probeHydration(context));
  }
  for (const probe of CHANGING_PROBES[fixture]) {
    features.push(await probe(context));
  }
  return { fixture, ok: features.every((feature) => feature.ok), features };
}

export function isFixtureName(value: string): value is FixtureName {
  return (FIXTURES as readonly string[]).includes(value);
}

export type { FeatureResult, ProbeContext } from './feature.ts';
