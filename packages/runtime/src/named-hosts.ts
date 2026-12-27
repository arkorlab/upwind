import dns, { type LookupAddress } from 'node:dns';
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
 * that is meant. undici's client asks the same of an address (`undici-clients.ts`).
 *
 * MongoDB's client asks for the service records behind a `mongodb+srv` address, which is what Atlas
 * hands out. workerd leaves the dot at the end of the names in them that Node.js takes off. A
 * client before release 7.8 found such a server to be none of those its replica set lists, and
 * connected to each of them once more, in every request.
 */

export interface HostOptions {
  readonly autoSelectFamily?: unknown;
  readonly family?: unknown;
  readonly host?: unknown;
  readonly lookup?: unknown;
  readonly servername?: unknown;
}

type Resolve = (...args: unknown[]) => unknown;
type Lookup = (
  name: string,
  options: Readonly<Record<string, unknown>>,
  answer: (error: unknown, found?: unknown, family?: unknown) => void,
) => unknown;
type Connect = (...args: unknown[]) => Socket;
/** What the application is told where the name server gives this answer for a name. */
type Tell = (name: string, answer: unknown) => unknown;

type Addresses = Map<string, Set<unknown>>;

/** Where every copy of this module finds the addresses: a client can be bundled apart from the runtime. */
const ADDRESSES = Symbol.for('upwind.looked-up-addresses');
/** How many names are kept. The oldest goes first. */
const NAMES_KEPT = 1000;

/** What a connection names (`family`) to go to an address of that kind and no other. */
const IPV4 = 4;
const IPV6 = 6;

/** The addresses the application was told for each name it asked for. */
function lookedUp(): Addresses {
  const known = Reflect.get(globalThis, ADDRESSES) as Addresses | undefined;
  if (known !== undefined) return known;
  const none: Addresses = new Map();
  Reflect.set(globalThis, ADDRESSES, none);
  return none;
}

/** The addresses in an answer: one or several, as text, or as records that say more of each. */
function addressesIn(answer: unknown): unknown[] {
  return [answer]
    .flat()
    .map((each: unknown) => (each as { readonly address?: unknown } | null)?.address ?? each);
}

function remembered(name: string, answer: unknown): unknown {
  const names = lookedUp();
  const known = names.get(name) ?? new Set();
  for (const address of addressesIn(answer)) known.add(address);
  names.delete(name);
  names.set(name, known);
  const [oldest] = names.keys();
  if (oldest !== undefined && names.size > NAMES_KEPT) names.delete(oldest);
  return answer;
}

/** Whether the application was told `address` for `name`, by the name server. */
export function isLookedUp(name: string, address: unknown): boolean {
  return lookedUp().get(name)?.has(address) === true;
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
  ['lookup', remembered],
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
    // `lookup` tells of an address and of its family.
    const told = (error: Error | null, found?: unknown, ...more: readonly unknown[]): void => {
      const said = found === undefined ? found : tell(name, found);
      Reflect.apply(answer, undefined, [error, said, ...more]);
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

/** The addresses a client's own `lookup` has for a name at once, as one does that has asked before. */
function addressesAtHand(lookup: Lookup, name: string): unknown[] {
  const atHand: unknown[] = [];
  lookup(name, { all: true }, (_error, found) => {
    if (found !== undefined) atHand.push(...addressesIn(found));
  });
  return atHand;
}

/**
 * A client's own `lookup`, asked for every address of a name, as Node.js has asked since release 20:
 * some have no other answer than the list. workerd asks for one address, and is given the first.
 */
function askedForAll(lookup: Lookup): Lookup {
  return (name, options, answer) => {
    return lookup(name, { ...options, all: true }, (error, found, family) => {
      const [first] = [found].flat() as readonly (Partial<LookupAddress> | undefined)[];
      answer(error, first?.address ?? first, first?.family ?? family);
    });
  };
}

/**
 * The options of a connection, by the server's name where its address was looked up for it. A
 * `lookup` that has yet to find one is left for workerd to ask: it may say no.
 */
export function byName<T extends HostOptions>(options: T): T {
  const { autoSelectFamily, family, host, servername } = options;
  const lookup = typeof options.lookup === 'function' ? (options.lookup as Lookup) : undefined;
  if (typeof servername === 'string' && lookedUp().has(servername)) {
    const isNamed = host === servername;
    const addresses =
      isNamed && lookup !== undefined ? addressesAtHand(lookup, servername) : [host];
    if (addresses.length > 0 && addresses.every((address) => isLookedUp(servername, address))) {
      return { ...options, host: servername, lookup: undefined };
    }
  }
  const isForAll = autoSelectFamily !== false && family !== IPV4 && family !== IPV6;
  return lookup !== undefined && isForAll ? { ...options, lookup: askedForAll(lookup) } : options;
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
        // A resolver has no `lookup`.
        const resolve = Reflect.get(resolver, method) as Resolve | undefined;
        if (resolve !== undefined) Reflect.set(resolver, method, telling(resolve, tell));
      }
    }
  }
  Object.assign(net, {
    connect: connectingByName(net.connect as Connect),
    createConnection: connectingByName(net.createConnection as Connect),
  });
}
