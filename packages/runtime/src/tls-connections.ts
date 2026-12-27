import { isIP } from 'node:net';
import type { Duplex } from 'node:stream';
import tls, { type ConnectionOptions, type PeerCertificate, type TLSSocket } from 'node:tls';

import { byName } from './named-hosts.ts';

/**
 * Encrypted connections, as the clients of databases and mail servers open them with `node:tls`.
 *
 * workerd checks every server's certificate and name itself, and says no to a client that asks for
 * less, before it has connected: "The options.checkServerIdentity option is not implemented". So
 * `mysql2`, which leaves the name out of the check unless told otherwise, could not connect to any
 * server over TLS, and an address with `rejectUnauthorized: false`, as many a tutorial has it, or
 * `tlsAllowInvalidCertificates=true` worked with none. What such a client asks for is given with the
 * check left in: it connects to a server with a certificate workerd takes, and to no other.
 *
 * An application's own check, of a certificate it pins, is still refused: workerd hands it nothing
 * to check. Whether a check is one is found by asking it ahead, about the server that is meant, and
 * seeing whether it looks at the certificate.
 *
 * Nor does it let a client name the protocols it speaks ("The options.ALPNProtocols option is not
 * implemented"). One that speaks HTTP/1.1 need not: it is what a server speaks that is told of none.
 *
 * A client that turns a connection to TLS, as those of MySQL and of mail servers do, names the
 * server (`servername`). Cloudflare takes no name for it ("The expectedServerHostname option is not
 * currently supported in startTls"), and checks the certificate for the host the connection was
 * made to: the name goes where it is that host.
 *
 * And workerd does not tell a server's certificate, which `mariadb` asks for to check the name once
 * more. It is told what is known of it: the name it was checked for.
 */

export type Check = NonNullable<ConnectionOptions['checkServerIdentity']>;
type Connect = (...args: unknown[]) => TLSSocket;

/** The name each connection's certificate was checked for. */
const CHECKED_FOR = new WeakMap<TLSSocket, string>();

/**
 * Whether workerd's own check is all that is left of `check`: the server named passes it whatever
 * certificate it has, and without a look at any part of it. A check that does look at one asks for
 * more, were it for a single host among many.
 */
export function asksNoMore(check: Check, name: string): boolean {
  if (check === tls.checkServerIdentity) return true;
  const seen = { isRead: false };
  // Whatever is done with a proxy, its handler is asked first how.
  const handler = new Proxy(
    {},
    {
      get: (): undefined => {
        seen.isRead = true;
      },
    },
  );
  const certificate = new Proxy({}, handler) as PeerCertificate;
  try {
    return !check(name, certificate) && !seen.isRead;
  } catch {
    return false;
  }
}

/** The host that a connection to be turned to TLS was made to, as both Node.js and workerd keep it. */
function hostOf(socket: Duplex | undefined): string | undefined {
  const host: unknown = socket === undefined ? undefined : Reflect.get(socket, '_host');
  return typeof host === 'string' ? host : undefined;
}

function speaksHttp1(protocols: ConnectionOptions['ALPNProtocols']): boolean {
  return Array.isArray(protocols) && protocols.includes('http/1.1');
}

/** The options without what asks for a weaker check than workerd's, or for what it does anyway. */
function checked(options: ConnectionOptions, name: string): ConnectionOptions {
  const { ALPNProtocols, checkServerIdentity, rejectUnauthorized, servername, ...others } = options;
  return {
    ...others,
    ...(ALPNProtocols !== undefined && !speaksHttp1(ALPNProtocols) && { ALPNProtocols }),
    ...(servername !== undefined && servername !== hostOf(options.socket) && { servername }),
    ...(rejectUnauthorized !== undefined && { rejectUnauthorized: true }),
    ...(checkServerIdentity !== undefined &&
      !asksNoMore(checkServerIdentity, name) && { checkServerIdentity }),
  };
}

function isOptions(value: unknown): value is ConnectionOptions {
  return typeof value === 'object' && value !== null;
}

/** What a connection is asked for with: `connect(options)`, `connect(port, host, options)`. */
function asked(args: readonly unknown[]): ConnectionOptions {
  const [, second] = args;
  const options = args.filter((value) => isOptions(value));
  const { host = second, ...others } = Object.assign({}, ...options) as ConnectionOptions;
  return { ...others, host } as ConnectionOptions;
}

/** The name a server's certificate is checked for. */
function nameOf({ host, servername, socket }: ConnectionOptions): unknown {
  return socket === undefined ? host : (servername ?? hostOf(socket));
}

/** What Node.js calls the server as it asks the client to check it. */
function calledAs({ host, servername, socket }: ConnectionOptions): string {
  const names = [servername, host, hostOf(socket)];
  return names.find((name) => typeof name === 'string' && name !== '') ?? 'localhost';
}

function checkedConnections(connect: Connect): Connect {
  return (...given) => {
    const named = given.map((value) => (isOptions(value) ? byName(value) : value));
    const server = calledAs(asked(named));
    const args = named.map((value) => (isOptions(value) ? checked(value, server) : value));
    const socket = connect(...args);
    const name = nameOf(asked(args));
    if (typeof name === 'string') CHECKED_FOR.set(socket, name);
    return socket;
  };
}

/** As much of the server's certificate as is known: none of it until the connection is made. */
function getPeerCertificate(this: TLSSocket): Partial<PeerCertificate> {
  const name = CHECKED_FOR.get(this);
  if (name === undefined || !this.authorized) return {};
  return {
    subject: { CN: name },
    subjectaltname: isIP(name) === 0 ? `DNS:${name}` : `IP Address:${name}`,
  };
}

/** Has clients that ask for a weaker check of the server connect with workerd's. */
export function installTlsConnections(): void {
  Object.assign(tls, { connect: checkedConnections(tls.connect as Connect) });
  Object.assign(tls.TLSSocket.prototype, { getPeerCertificate });
}
