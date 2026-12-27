import dns from 'node:dns';
import dnsPromises from 'node:dns/promises';
import net, { type Socket } from 'node:net';

/**
 * The servers a client looks up itself.
 *
 * nodemailer, since its version 10, asks the name server for `smtp.gmail.com`, connects to one of
 * the addresses, and says which name the server has. workerd checks a server's certificate for the
 * host a connection was made to, whichever name it is told, so the certificate was checked for the
 * address, and no mail left over TLS: "proxy request failed, cannot connect to the specified
 * address". The connection is made by the name here, which workerd looks up as well. An address
 * that was not looked up for that name is left as it is: it may be one server of many, and the one
 * that is meant.
 *
 * MongoDB's client asks for the service records behind a `mongodb+srv` address, which is what Atlas
 * hands out. workerd leaves the dot at the end of the names in them that Node.js takes off. A
 * client before release 7.8 found such a server to be none of those its replica set lists, and
 * connected to each of them once more, in every request.
 */

export interface HostOptions {
  readonly host?: unknown;
  readonly lookup?: unknown;
  readonly servername?: unknown;
}

type Resolve = (...args: unknown[]) => unknown;
type Connect = (...args: unknown[]) => Socket;
/** What the application is told where the name server gives this answer for a name. */
type Tell = (name: string, answer: unknown) => unknown;

/** The addresses the application was told for each name it asked for. */
const ADDRESSES = new Map<string, Set<unknown>>();
/** How many names are kept. The oldest goes first. */
const NAMES_KEPT = 1000;

function remembered(name: string, addresses: unknown): unknown {
  const known = ADDRESSES.get(name) ?? new Set();
  for (const address of addresses as readonly unknown[]) known.add(address);
  ADDRESSES.delete(name);
  ADDRESSES.set(name, known);
  const [oldest] = ADDRESSES.keys();
  if (oldest !== undefined && ADDRESSES.size > NAMES_KEPT) ADDRESSES.delete(oldest);
  return addresses;
}

/** Service records with the names as Node.js gives them. Any other answer is given as it is. */
function services(_name: string, records: unknown): unknown {
  if (!Array.isArray(records)) return records;
  return (records as readonly (string | { readonly name?: string })[]).map((record) => {
    return typeof record === 'object' && record.name?.endsWith('.') === true
      ? { ...record, name: record.name.slice(0, -1) }
      : record;
  });
}

const TOLD: ReadonlyMap<string, Tell> = new Map([
  ['resolve4', remembered],
  ['resolve6', remembered],
  ['resolve', services],
  ['resolveSrv', services],
]);

function calledBack(resolve: Resolve, tell: Tell): Resolve {
  function resolved(this: unknown, ...args: unknown[]): unknown {
    const [name] = args;
    const answer = args.at(-1);
    if (typeof name !== 'string' || typeof answer !== 'function') {
      return Reflect.apply(resolve, this, args);
    }
    const told = (error: Error | null, found?: unknown): void => {
      Reflect.apply(answer, undefined, [error, found === undefined ? found : tell(name, found)]);
    };
    return Reflect.apply(resolve, this, [...args.slice(0, -1), told]);
  }
  return resolved;
}

function promised(resolve: Resolve, tell: Tell): Resolve {
  async function resolved(this: unknown, ...args: unknown[]): Promise<unknown> {
    return tell(String(args[0]), await Reflect.apply(resolve, this, args));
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

/** Tells of the servers looked up as Node.js does, and connects to one by its name. */
export function installNamedHosts(): void {
  // The same as Node.js has there. workerd has the namespace of a module, which nothing replaces.
  Reflect.set(dns, 'promises', dnsPromises);
  const resolvers = [
    { telling: calledBack, of: [dns, dns.Resolver.prototype] },
    { telling: promised, of: [dnsPromises, dnsPromises.Resolver.prototype] },
  ];
  for (const { telling, of } of resolvers) {
    for (const resolver of of) {
      for (const [method, tell] of TOLD) {
        Reflect.set(resolver, method, telling(Reflect.get(resolver, method) as Resolve, tell));
      }
    }
  }
  Object.assign(net, {
    connect: connectingByName(net.connect as Connect),
    createConnection: connectingByName(net.createConnection as Connect),
  });
}
