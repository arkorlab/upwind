import { isResourceCacheBridgeSource, resourceCacheBridge } from '@stayingupwind/core/next';
import { installNextCacheRegistry } from '@stayingupwind/core/paas';

import { registerNextTransform } from './source-loader.ts';

const state = { installed: false };

/** Same-realm hooks cover native require of Turbopack chunks as well as Next's source modules. */
export function installNextResourceCacheLoader(): void {
  if (state.installed) return;
  state.installed = true;
  installNextCacheRegistry();
  registerNextTransform((url, source) => {
    if (!isResourceCacheBridgeSource(source)) return source;
    try {
      return resourceCacheBridge(source).contents;
    } catch (error) {
      throw new Error(
        `upwind: failed to bridge Next cache module ${url}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  });
}
