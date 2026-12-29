import { DEPLOYMENT_ID_PREFIX } from '@stayingupwind/core/bundle';
import { createId } from '@stayingupwind/core/util';
import type { CacheHost } from '@stayingupwind/runtime/cache-host';
import { exports } from 'cloudflare:workers';

import { cacheHostFor } from '../../src/function/cache-host.ts';

export interface FunctionCache {
  readonly host: CacheHost;
  readonly scopeId: string;
}

/**
 * The cache a deployment's Function reaches, of a scope made for it: the client a Function is
 * given, the gateway, the scope's object and KV. `copyCache` is the Cache API's cache its data
 * center keeps copies in.
 */
export async function functionCache(copyCache: string): Promise<FunctionCache> {
  const scopeId = createId(DEPLOYMENT_ID_PREFIX);
  const seeded = await exports.CacheControl.seedScope({
    scope: {
      scopeId,
      organizationId: 'org_site',
      projectId: 'site',
      environmentId: 'production',
      deploymentId: scopeId,
      keySchemaVersion: 1,
      buildId: 'build-site',
    },
  });
  const binding = cacheHostFor({ copyCache, copyKeyOrigin: 'https://copies.invalid' })({
    env: {
      ARKOR_CACHE_GATEWAY_URL: 'https://cache.invalid',
      ARKOR_CACHE_TOKEN: seeded.kind === 'conflict' ? '' : seeded.token,
      NEXT_DEPLOYMENT_ID: scopeId,
    },
    fetchImpl: (request) => exports.default.fetch(request),
  });
  if (binding === undefined) throw new Error('no cache for the Function');
  return { host: binding.host, scopeId };
}
