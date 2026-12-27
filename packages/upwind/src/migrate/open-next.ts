import path from 'node:path';

import { exists } from './files.ts';
import { sourceFilesWith } from './source-files.ts';

/** What a project brings from OpenNext: its package, its configuration, and the code that calls it. */

export interface OpenNextFacts {
  readonly dependency: boolean;
  readonly config: string | undefined;
  /** Files that call `getCloudflareContext`, relative to the project. */
  readonly contextCalls: readonly string[];
  /** Whether `next.config` calls `initOpenNextCloudflareForDev`. */
  readonly devInit: boolean;
}

const CONFIGS = ['open-next.config.ts', 'open-next.config.mjs', 'open-next.config.js'];

/** Everything the project brings from OpenNext, read and never run. */
export async function openNextOf(
  projectDir: string,
  given: { readonly dependency: boolean; readonly nextConfig: string | undefined },
): Promise<OpenNextFacts> {
  let config: string | undefined;
  for (const file of CONFIGS) {
    config ??= (await exists(path.join(projectDir, file))) ? file : undefined;
  }
  const used = given.dependency || config !== undefined;
  return {
    dependency: given.dependency,
    config,
    contextCalls: used ? await sourceFilesWith(projectDir, 'getCloudflareContext') : [],
    devInit: given.nextConfig?.includes('initOpenNextCloudflareForDev') === true,
  };
}
