import { createCloudflareClient } from '../../src/deploy/cloudflare/client.ts';
import type { AccountScope } from '../../src/deploy/cloudflare/workers.ts';
import type { FakeCloudflare } from './fake-cloudflare.ts';

export interface LateListing {
  readonly scope: AccountScope;
  /** How often the Worker's deployments were listed. */
  readonly asked: () => number;
}

/** The account, listing no deployment of the Worker the first `times` it is asked. */
export function listingLate(fake: FakeCloudflare, worker: string, times: number): LateListing {
  let asked = 0;
  const client = createCloudflareClient({
    apiToken: 'token',
    fetch: async (input, init) => {
      const { pathname } = new URL(input instanceof Request ? input.url : input);
      if (pathname.endsWith(`/${worker}/deployments`)) {
        asked += 1;
        if (asked <= times) {
          return Response.json({ success: true, errors: [], result: { deployments: [] } });
        }
      }
      return fake.fetch(input, init);
    },
    sleep: () => Promise.resolve(),
  });
  return { scope: { client, accountId: 'account-1' }, asked: () => asked };
}
