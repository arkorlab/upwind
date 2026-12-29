import type { VercelRequestContext } from './request-context.ts';

/**
 * Which client a request is served by, where an application keeps one for the process: a request's
 * own, since workerd ties a connection to the request that opened it (`database-pools.ts`,
 * `redis-clients.ts`). And how long the request lasts: until what it has begun with its client is
 * done (`outlasting`).
 *
 * The request is the context object the runtime publishes under
 * `globalThis[Symbol.for('@vercel/request-context')]` (`request-context.ts`), read through that
 * global rather than imported: a driver can be bundled into a module of its own, apart from the
 * runtime, and the global is the one thing both see.
 */

const REQUEST_CONTEXT = Symbol.for('@vercel/request-context');

interface RequestContextHolder {
  readonly get: () => unknown;
}

/** What this module asks of a request. */
type ServedRequest = Partial<Pick<VercelRequestContext, 'afterResponse' | 'waitUntil'>>;

/** The request being served, as the object its context is; `undefined` outside one. */
function servedRequest(): ServedRequest | undefined {
  const holder: unknown = Reflect.get(globalThis, REQUEST_CONTEXT);
  if (typeof holder !== 'object' || holder === null) return undefined;
  const { get } = holder as Partial<RequestContextHolder>;
  if (typeof get !== 'function') return undefined;
  const context = get();
  return typeof context === 'object' && context !== null ? context : undefined;
}

/** Keeps the request being served going until `work` has settled, where it is answered before. */
export function holdRequest(work: Promise<unknown>): void {
  try {
    servedRequest()?.waitUntil?.(work);
  } catch {
    // The request has ended already, and what it left undone with it.
  }
}

/** How soon a request that outlasts its answer looks whether what it has begun is done. */
const LOOK_MS = 50;
/** How long it waits at most from look to look, each twice as long as the one before. */
const LONGEST_LOOK_MS = 5000;
/** How many looks in a row find it done: what follows from it may begin between two. */
const LOOKS = 2;

function sleep(duration: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, duration);
  });
}

/** Settles once nothing `isUnderWay`: at once, where nothing is as it is called. */
async function untilDone(isUnderWay: () => boolean): Promise<void> {
  let wait = LOOK_MS;
  let looks = isUnderWay() ? 0 : LOOKS;
  while (looks < LOOKS) {
    await sleep(wait);
    if (isUnderWay()) {
      looks = 0;
      wait = Math.min(2 * wait, LONGEST_LOOK_MS);
    } else {
      looks += 1;
      wait = LOOK_MS;
    }
  }
}

/**
 * Has `request` last, once it is answered, until nothing it has begun is under way.
 *
 * In Node.js an answer ends none of it: a row that is being written is written, and a client that is
 * connecting is connected, for the next request as well. On workerd it ends with the request, and
 * what an application keeps of it at module scope, `client.connect()` for one, never settles: a
 * first request answered without the database had every later one fail with "This promise was
 * created by a request that has since ended, so it can never settle".
 */
function outlasting(request: ServedRequest, isUnderWay: () => boolean): void {
  request.afterResponse?.(() => untilDone(isUnderWay));
}

/** Whether a client has something under way: a connection that is in use, or being made. */
type InUse<T> = (client: T) => boolean;

/**
 * Which client a call is served by: `template` outside a request, otherwise the request's own, made
 * by `create` the first time the request asks. The request lasts while it `isInUse`.
 */
export function eachRequest<T>(template: T, create: () => T, isInUse?: InUse<T>): () => T {
  const clients = new WeakMap<ServedRequest, T>();
  return () => {
    const request = servedRequest();
    if (request === undefined) return template;
    const known = clients.get(request);
    if (known !== undefined) return known;
    const client = create();
    clients.set(request, client);
    if (isInUse !== undefined) outlasting(request, () => isInUse(client));
    return client;
  };
}

/** The same, but that the request `template` was created in is served by it too. */
export function perRequest<T>(template: T, create: () => T, isInUse?: InUse<T>): () => T {
  const createdIn = servedRequest();
  const current = eachRequest(
    template,
    () => (servedRequest() === createdIn ? template : create()),
    isInUse,
  );
  // From the start, for what the template is told to do before anything else asks for it.
  current();
  return current;
}

/**
 * What `read` has of what an application made, as the application set it up: for what each request
 * is given in its place. Next.js evaluates the modules of a route in the first request that needs
 * them, and that request, which the same instance serves, may change it later for itself. Until a
 * timer fires, though, it has waited for nothing but its modules.
 */
export function asMade<T>(read: () => T): () => T {
  if (servedRequest() === undefined) return read;
  let made: T | undefined;
  setTimeout(() => {
    made = read();
  }, 0);
  return () => made ?? read();
}

/** What a request has begun and not ended, where no client of its own can be asked. */
interface Begun {
  count: number;
}

const begunBy = eachRequest<Begun>(
  { count: 0 },
  () => ({ count: 0 }),
  ({ count }) => count > 0,
);

/** Has the request being served last until what it begins now has ended, as it is told by a call. */
export function begin(): () => void {
  const begun = begunBy();
  begun.count += 1;
  return () => {
    begun.count -= 1;
  };
}

/** `work`, for as long as which the request being served lasts. */
export async function lasting<T>(work: Promise<T>): Promise<T> {
  const end = begin();
  try {
    return await work;
  } finally {
    end();
  }
}
