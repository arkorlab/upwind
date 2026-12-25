import type { IncomingMessage } from 'node:http';

import { CONNECTING_IP_HEADER, FORWARDED_FOR_HEADER } from '@stayingupwind/core/request';

/** The names an application reads its visitor's address under. */
const ADDRESS_HEADERS = [CONNECTING_IP_HEADER, FORWARDED_FOR_HEADER, 'x-real-ip'] as const;

/**
 * Take off a request the address it says it comes from, which a deployment believes no client about.
 *
 * Next.js then writes the address of the connection in `x-forwarded-for`, as it does wherever a
 * request names none (`handleRequest`, `server/base-server.ts`). `cf-connecting-ip` stays away: an
 * application that passes its visitor's headers on to a host behind Cloudflare would be refused for
 * it from here, though not from the Worker it is deployed as.
 */
export function dropClaimedAddress(request: IncomingMessage): void {
  for (const name of ADDRESS_HEADERS) {
    Reflect.deleteProperty(request.headers, name);
  }
}
