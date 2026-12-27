import { probeHydration } from './browser.ts';
/** Which probes each fixture is held to, and one call that runs them in order. */
import {
  probeCacheComponents,
  probeRuntimeTag,
  probeShellFirst,
  probeShellPrerendered,
  probeShellTag,
  probeStreaming,
} from './cache-components.ts';
import { probeCookiePage, probeOgImage, probeStaticPage } from './core.ts';
import type { FeatureResult, ProbeContext } from './feature.ts';
import { probeAssets, probeSourceEdit } from './shared.ts';

type Probe = (context: ProbeContext) => Promise<FeatureResult>;

export type FixtureName = 'core' | 'cache-components';

export const FIXTURES: readonly FixtureName[] = ['core', 'cache-components'];

/**
 * In order. `source-edit` and `shell-prerendered` run before `tag-revalidation-shell` because they
 * read the shell the build prerendered, which revalidating the shell's tag replaces: a build that
 * left an old shell in place would be seen only after the new code had made it again.
 */
const PROBES: Readonly<Record<FixtureName, readonly Probe[]>> = {
  core: [probeStaticPage, probeCookiePage, probeOgImage, probeAssets, probeSourceEdit],
  'cache-components': [
    probeSourceEdit,
    probeShellFirst,
    probeShellPrerendered,
    probeStreaming,
    probeCacheComponents,
    probeRuntimeTag,
    probeShellTag,
    probeAssets,
  ],
};

/** The features the comparison is about, as opposed to the harness's own integrity checks. */
export const FEATURES: Readonly<Record<FixtureName, readonly string[]>> = {
  core: ['static-page', 'cookie-page', 'og-image'],
  'cache-components': [
    'shell-first',
    'shell-prerendered',
    'streaming',
    'cache-components',
    'tag-revalidation-runtime',
    'tag-revalidation-shell',
  ],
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
  return { fixture, ok: features.every((feature) => feature.ok), features };
}

export function isFixtureName(value: string): value is FixtureName {
  return (FIXTURES as readonly string[]).includes(value);
}

export type { FeatureResult, ProbeContext } from './feature.ts';
