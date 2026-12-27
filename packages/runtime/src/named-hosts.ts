import dns, { type LookupAddress } from 'node:dns';
import dnsPromises from 'node:dns/promises';
import net, { isIP, isIPv6, type Socket } from 'node:net';
import { TLSSocket } from 'node:tls';

/**
 * The servers a client looks up itself.
 *
 * nodemailer, since its version 10, asks the name server for `smtp.gmail.com`, connects to the
 * address it is told, or with a `lookup` that knows all of them, and says which name the server has.
 * workerd checks a server's certificate for the host a connection was made to, whichever name it is
 * told, so the certificate was checked for the address, and no mail left over TLS: "proxy request
 * failed, cannot connect to the specified address". The connection is made by the name here, which
 * workerd looks up as well. An address that was not looked up for that name is left as it is: it may
 * be one server of many, and the one that is meant. undici's client asks the same of an address
 * (`undici-clients.ts`).
 *
 * MongoDB's client asks for the service records behind a `mongodb+srv` address, which is what Atlas
 * hands out. workerd leaves the dot at the end of the names in them that Node.js takes off. A
 * client before release 7.8 found such a server to be none of those its replica set lists, and
 * connected to each of them once more, in every request.
 */

/** What a client says of the server it connects to. */
interface Target {
  readonly autoSelectFamily?: unknown;
  readonly family?: unknown;
  readonly hints?: unknown;
  readonly host?: unknown;
  readonly lookup?: unknown;
  readonly servername?: unknown;
}

type Resolve = (...args: unknown[]) => unknown;
type Answer = (error: unknown, found?: unknown, family?: unknown) => void;
type Lookup = (name: unknown, options: Target, answer: Answer) => unknown;
type Connect = (this: Socket, ...args: unknown[]) => Socket;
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

/** An address as a URL writes it, which is one of the many ways there are to write an IPv6 address. */
function spelled(address: unknown): unknown {
  const url = `http://[${String(address)}]`;
  // One with a zone (`fe80::1%eth0`) has no place in a URL.
  return isIPv6(String(address)) && URL.canParse(url) ? new URL(url).hostname : address;
}

function remembered(name: string, answer: unknown): unknown {
  const names = lookedUp();
  const known = names.get(name) ?? new Set();
  for (const address of addressesIn(answer)) known.add(spelled(address));
  names.delete(name);
  names.set(name, known);
  const [oldest] = names.keys();
  if (oldest !== undefined && names.size > NAMES_KEPT) names.delete(oldest);
  return answer;
}

/** Whether the application was told `address` for `name`, by the name server. */
export function isLookedUp(name: string, address: unknown): boolean {
  return lookedUp().get(name)?.has(spelled(address)) === true;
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
  // `promisify` reads there what `lookup` tells of (`{ address, family }`).
  for (const key of Object.getOwnPropertySymbols(resolve)) {
    Reflect.set(resolved, key, Reflect.get(resolve, key));
  }
  return resolved;
}

function promised(resolve: Resolve, tell: Tell): Resolve {
  async function resolved(this: unknown, ...args: unknown[]): Promise<unknown> {
    return tell(String(args[0]), await Reflect.apply(resolve, this, args));
  }
  return resolved;
}

/** Whether the application was told each of `addresses` for `name`, by the name server. */
function areLookedUp(name: unknown, addresses: readonly unknown[]): boolean {
  if (typeof name !== 'string' || addresses.length === 0) return false;
  return addresses.every((address) => isLookedUp(name, address));
}

/**
 * What a client's own `lookup` is asked for: every address there is, as Node.js has asked since
 * release 20, but where the connection is to be of one family. Some have no other answer than the
 * list, for which workerd does not ask.
 */
function wanted({ autoSelectFamily, family, hints }: Target): Target & { readonly all: boolean } {
  return { all: autoSelectFamily !== false && family !== IPV4 && family !== IPV6, family, hints };
}

/** A `lookup` that tells workerd what the client's own has told: the first address, or an error. */
function asTold(...[error, found, family]: Parameters<Answer>): Lookup {
  const [first] = [found].flat() as readonly (Partial<LookupAddress> | undefined)[];
  return (_name, _options, tell) => {
    tell(error, first?.address ?? first, first?.family ?? family);
  };
}

/**
 * Connects by the server's name where its client goes to an address that was looked up for it. A
 * `lookup` of the client's own is asked first, and heeded: it may say no, or know of a server that
 * the name server does not.
 */
function connectingByName(connect: Connect): Connect {
  function connecting(this: Socket, ...args: unknown[]): Socket {
    // `net.connect` hands them on as one array.
    const [target, connected] = args.flat();
    if (typeof target !== 'object' || target === null) return Reflect.apply(connect, this, args);
    const { host = 'localhost', lookup, servername } = target as Target;
    // Whom the server's certificate is to name, were it once the connection is turned to TLS.
    const name = servername ?? (this instanceof TLSSocket ? host : undefined);
    const goOn = (addresses: readonly unknown[], otherwise: Target): Socket => {
      const byName = { ...target, host: name, lookup: undefined };
      const chosen = areLookedUp(name, addresses) ? byName : otherwise;
      return Reflect.apply(connect, this, [chosen, connected]);
    };
    if (typeof lookup !== 'function' || isIP(String(host)) !== 0) return goOn([host], target);
    Reflect.set(this, 'connecting', true);
    (lookup as Lookup)(host, wanted(target), (...told) => {
      // Given up in the meantime.
      if (!this.connecting) return;
      Reflect.set(this, 'connecting', false);
      const [refusal, found] = told;
      const addresses = (refusal ?? undefined) === undefined ? addressesIn(found) : [];
      try {
        goOn(addresses, { ...target, lookup: asTold(...told) });
      } catch (error) {
        // What it told is no address.
        this.destroy(error as Error);
      }
    });
    return this;
  }
  return connecting;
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
  // What `net.connect` and `tls.connect` connect with too.
  const { prototype } = net.Socket;
  const connect = Reflect.get(prototype, 'connect') as Connect;
  Object.assign(prototype, { connect: connectingByName(connect) });
}
