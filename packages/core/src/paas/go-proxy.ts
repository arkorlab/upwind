import type { DeploymentBundle } from '../bundle/schema.ts';

/** A private Fetcher for this deployment's Go Proxy guest. */
export const GO_PROXY_BINDING = 'UPWIND_GO_PROXY';

/** Path-only matchers leave their Go guest in the ordinary middleware Function. */
export function goProxyGuest(
  bundle: Pick<DeploymentBundle, 'middleware' | 'functions'>,
): 'middleware' | 'goProxy' | undefined {
  if (bundle.middleware?.runtime !== 'go') return undefined;
  return bundle.functions.goProxy === undefined ? 'middleware' : 'goProxy';
}
