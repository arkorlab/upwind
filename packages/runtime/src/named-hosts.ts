import dns from 'node:dns';
import net, { type Socket } from 'node:net';

/**
 * Connections to a server whose address the application has looked up itself, as nodemailer does
 * since its version 10: it asks the name server for `smtp.gmail.com`, connects to one of the
 * addresses, and says which name the server has.
 *
 * workerd checks a server's certificate for the host a connection was made to, whichever name it is
 * told, so the certificate was checked for the address, and no mail left over TLS: "proxy request
 * failed, cannot connect to the specified address". The connection is made by the name here, which
 * workerd looks up as well. An address that was not looked up for that name is left as it is: it
 * may be one server of many, and the one that is meant.
 */

export interface HostOptions {
  readonly host?: unknown;
  readonly lookup?: unknown;
  readonly servername?: unknown;
}

type Resolve = (...args: unknown[]) => unknown;
type Connect = (...args: unknown[]) => Socket;

/** The addresses the application was told for each name it asked for. */
const ADDRESSES = new Map<string, Set<unknown>>();
/** How many names are kept. The oldest goes first. */
const NAMES_KEPT = 1000;

function remember(name: string, addresses: readonly unknown[]): void {
  const known = ADDRESSES.get(name) ?? new Set();
  for (const address of addresses) known.add(address);
  ADDRESSES.delete(name);
  ADDRESSES.set(name, known);
  const [oldest] = ADDRESSES.keys();
  if (oldest !== undefined && ADDRESSES.size > NAMES_KEPT) ADDRESSES.delete(oldest);
}

function remembering(resolve: Resolve): Resolve {
  function resolved(this: unknown, ...args: unknown[]): unknown {
    const [name] = args;
    const answer = args.at(-1);
    if (typeof name !== 'string' || typeof answer !== 'function') {
      return Reflect.apply(resolve, this, args);
    }
    const told = (error: Error | null, addresses?: readonly unknown[]): void => {
      if (addresses !== undefined) remember(name, addresses);
      Reflect.apply(answer, undefined, [error, addresses]);
    };
    return Reflect.apply(resolve, this, [...args.slice(0, -1), told]);
  }
  return resolved;
}

/** The options of a connection, by the server's name where its address was looked up for it. */
export function byName<T extends HostOptions>(options: T): T {
  const { host, lookup, servername } = options;
  const addresses = typeof servername === 'string' ? ADDRESSES.get(servername) : undefined;
  const lookedUp = host === servername ? lookup !== undefined : addresses?.has(host);
  if (addresses === undefined || lookedUp !== true) return options;
  return { ...options, host: servername, lookup: undefined };
}

function connectingByName(connect: Connect): Connect {
  return (options, ...rest) =>
    connect(typeof options === 'object' && options !== null ? byName(options) : options, ...rest);
}

/** Has a connection to an address the application looked up made by the server's name. */
export function installNamedHosts(): void {
  for (const resolver of [dns, dns.Resolver.prototype]) {
    Object.assign(resolver, {
      resolve4: remembering(Reflect.get(resolver, 'resolve4') as Resolve),
      resolve6: remembering(Reflect.get(resolver, 'resolve6') as Resolve),
    });
  }
  Object.assign(net, {
    connect: connectingByName(net.connect as Connect),
    createConnection: connectingByName(net.createConnection as Connect),
  });
}
