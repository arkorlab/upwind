import { isIP } from 'node:net';
import tls, { type ConnectionOptions, type PeerCertificate, type TLSSocket } from 'node:tls';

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

/** The host that a connection was made to, as both Node.js and workerd keep it. */
function hostOf(socket: unknown): string | undefined {
  const { _host: host } = (socket ?? {}) as { readonly _host?: unknown };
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

/** What Node.js calls the server as it asks the client to check it. */
function calledAs({ host, servername, socket }: ConnectionOptions): string {
  const names = [servername, host, hostOf(socket)];
  return names.find((name) => typeof name === 'string' && name !== '') ?? 'localhost';
}

function checkedConnections(connect: Connect): Connect {
  return (...given) => {
    const server = calledAs(asked(given));
    return connect(...given.map((value) => (isOptions(value) ? checked(value, server) : value)));
  };
}

/**
 * Whom workerd checked the certificate for: the host that the connection was made to, whatever name
 * was given for it. Only one that was turned to TLS is checked for the name, where one is taken.
 */
function checkedFor(socket: TLSSocket): string | undefined {
  const { servername } = socket;
  // One that was turned to TLS was made by the socket that it took over.
  const made = hostOf(Reflect.get(socket, '_parentWrap'));
  return hostOf(socket) ?? (typeof servername === 'string' ? servername : made);
}

/** As much of the server's certificate as is known: none of it until the connection is made. */
function getPeerCertificate(this: TLSSocket): Partial<PeerCertificate> {
  const host = checkedFor(this);
  if (host === undefined || !this.authorized) return {};
  // An IPv6 address is kept as a URL has it.
  const name = host.replaceAll(/[[\]]/gu, '');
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
