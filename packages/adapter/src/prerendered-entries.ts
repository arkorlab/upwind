import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { isTemplate, type Prerender } from '@stayingupwind/core/bundle';

import type { RouteCode } from './collect.ts';

/** The build's record of its Server Actions, each with the modules of the pages that have it. */
const ACTIONS_MANIFEST = path.join('server', 'server-reference-manifest.json');

interface ActionsManifest {
  readonly node?: Readonly<
    Record<string, { readonly workers?: Readonly<Record<string, unknown>> } | undefined>
  >;
}

/**
 * The entries whose code did its work as the application was built: every page of theirs was made,
 * for good, and none has a Server Action for a visitor to run. Draft mode, which renders any page
 * again, is not counted.
 */
export interface PrerenderedEntries {
  /** Those with no other page to make. */
  readonly whole: ReadonlySet<string>;
  /** Those that render a path the build did not know of, as it is asked for. */
  readonly open: ReadonlySet<string>;
}

export const NONE_PRERENDERED: PrerenderedEntries = { whole: new Set(), open: new Set() };

/** The built modules of the pages that have a Server Action, by their files. */
async function modulesWithActions(distDir: string): Promise<ReadonlySet<string>> {
  let manifest: ActionsManifest;
  try {
    const text = await readFile(path.join(distDir, ACTIONS_MANIFEST), 'utf8');
    manifest = JSON.parse(text) as ActionsManifest;
  } catch {
    // A build with no App Router writes none.
    return new Set();
  }
  return new Set(
    Object.values(manifest.node ?? {})
      .flatMap((action) => Object.keys(action?.workers ?? {}))
      .map((page) => path.join(distDir, 'server', `${page}.js`)),
  );
}

/** Whether a page is all made, and stays as it is for as long as the deployment is up. */
function isFinal({ postponed, initialRevalidate = false }: Prerender): boolean {
  return postponed === undefined && initialRevalidate === false;
}

/**
 * Whether a route renders none but the pages the build made: it has no parameters, or admits no
 * others than those it was given. With Cache Components a page is one more kind of its own, whose
 * static half alone the build is sure to have made.
 */
function isWhole(route: string, pages: readonly Prerender[]): boolean {
  const closed = !isTemplate(route) || pages.some((page) => page.parentFallbackMode === false);
  return closed && pages.every((page) => page.renderingMode !== 'PARTIALLY_STATIC');
}

export async function prerenderedEntries(
  routes: readonly RouteCode[],
  prerenders: readonly Prerender[],
  distDir: string,
): Promise<PrerenderedEntries> {
  const acting = await modulesWithActions(distDir);
  const whole = new Set<string>();
  const open = new Set<string>();
  for (const { id, module } of routes) {
    const pages = prerenders.filter(({ route }) => route === id);
    const isMade =
      pages.length > 0 &&
      module !== undefined &&
      !acting.has(module.filePath) &&
      pages.every((page) => isFinal(page));
    if (isMade) (isWhole(id, pages) ? whole : open).add(id);
  }
  return { whole, open };
}
