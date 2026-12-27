import { UPWIND_AUTH_LOCAL_HOST_ENV } from '@stayingupwind/core/paas';

import { envValue } from './environment.ts';

/**
 * Is this request for a name that is this machine's own?
 *
 * A listener on loopback says where a connection ends (`isLocalDevelopment`), and not who is at its
 * other end. A page served from `evil.test`, once that name's DNS points at loopback, is same-origin
 * with this server and reads whatever it answers: that is a rebinding attack. A tunnel ends here
 * too, and brings anybody who has its address. Neither can change which name the request is for: a
 * browser writes the one that was opened into `Host`, and a tunnel or a proxy hands it on, there or
 * in `X-Forwarded-Host`.
 *
 * So the name has to be one nobody else can point here. An address has no DNS to point, `localhost`
 * and every name under it are loopback's own (RFC 6761), and a name given to `upwind dev` as its
 * `--hostname` is one its developer chose. *Every* name a request claims has to be one of those, as
 * for the endpoints `upwind dev` serves itself: a proxy that writes `localhost` into `Host` leaves
 * the name the visitor used beside it.
 *
 * A client that writes its own `Host` through a tunnel of bare TCP is not told apart, since nothing
 * in its request says where it came from. That is why the documentation asks for a real provider
 * before one is opened.
 */

/** Loopback, in the one spelling a URL gives each address: 127.0.0.0/8, the same mapped, and `::1`. */
const LOOPBACK_ADDRESS = /^(?:127(?:\.\d{1,3}){3}|\[::ffff:7f[\da-f]{2}:[\da-f]{1,4}\]|\[::1\])$/u;

/**
 * The hostname a host header carries, as a URL writes it — lowercase, in its ASCII form, an address
 * in its one spelling — and without the dot that says "from the root". Nothing for a header that
 * carries none.
 */
function hostnameOf(header: string): string | undefined {
  try {
    const { hostname } = new URL(`http://${header.trim()}`);
    return hostname.endsWith('.') ? hostname.slice(0, -1) : hostname;
  } catch {
    return undefined;
  }
}

function isOwnName(header: string): boolean {
  const name = hostnameOf(header);
  if (name === undefined) {
    return false;
  }
  if (name === 'localhost' || name.endsWith('.localhost') || LOOPBACK_ADDRESS.test(name)) {
    return true;
  }
  const asked = envValue(UPWIND_AUTH_LOCAL_HOST_ENV);
  return asked !== undefined && name === hostnameOf(asked);
}

export function isLocalRequest(headers: Headers): boolean {
  const forwarded = (headers.get('x-forwarded-host') ?? '')
    .split(',')
    .filter((name) => name.trim() !== '');
  // A request with no `Host` is not one HTTP/1.1 allows, and one that names nothing names nothing of
  // this machine's.
  return [headers.get('host') ?? '', ...forwarded].every((name) => isOwnName(name));
}
