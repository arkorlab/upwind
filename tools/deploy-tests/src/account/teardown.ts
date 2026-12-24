import { type Ask, everyPage, gone, json, RefusedError, resultOf } from './cloudflare.ts';
import type { Made } from './ledger.ts';

/**
 * What an application had on the account, deleted: its route first, so that nothing is served, then
 * its Workers, its namespaces and its buckets.
 *
 * A bucket is deleted only once it is empty, and emptying one object by object would be most of what
 * a run asks of the API. Cloudflare empties one by itself where it is asked to, in the background; a
 * bucket is given that long, and deleted later.
 */

/** Where the account's own things are, and its zone's. */
export interface Place {
  /** `/accounts/<id>` */
  readonly account: string;
  /** `/zones/<id>` */
  readonly zone: string;
}

/** What R2 answers a deletion of a bucket that still holds objects with. */
const BUCKET_NOT_EMPTY = 10_008;
const NOT_FOUND = 404;

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function deleteScript(ask: Ask, place: Place, name: string): Promise<void> {
  // `force`: a Worker another one binds goes all the same, and its Durable Objects with it.
  const query = new URLSearchParams({ force: 'true' });
  await gone(ask, `${place.account}/workers/scripts/${encodeURIComponent(name)}`, { query });
}

export async function deleteKv(ask: Ask, place: Place, id: string): Promise<void> {
  await gone(ask, `${place.account}/storage/kv/namespaces/${encodeURIComponent(id)}`);
}

export async function deleteRoute(ask: Ask, place: Place, id: string): Promise<void> {
  await gone(ask, `${place.zone}/workers/routes/${encodeURIComponent(id)}`);
}

function bucketPath(place: Place, name: string): string {
  return `${place.account}/r2/buckets/${encodeURIComponent(name)}`;
}

/** Have Cloudflare delete everything in a bucket; whether there is such a bucket. */
export async function emptyBucket(ask: Ask, place: Place, name: string): Promise<boolean> {
  try {
    await resultOf(ask, 'POST', `${bucketPath(place, name)}/jobs`, {
      ...json({ jobType: 'prefixDelete', prefix: '' }),
    });
    return true;
  } catch (error) {
    if (error instanceof RefusedError && error.status === NOT_FOUND) {
      return false;
    }
    throw error;
  }
}

/** Delete a bucket; whether it is gone, which one that still holds objects is not. */
export async function deleteBucket(ask: Ask, place: Place, name: string): Promise<boolean> {
  try {
    await gone(ask, bucketPath(place, name));
    return true;
  } catch (error) {
    if (error instanceof RefusedError && error.codes.includes(BUCKET_NOT_EMPTY)) {
      return false;
    }
    throw error;
  }
}

/** The buckets being emptied, each deleted once it is. */
export class Emptying {
  readonly #ask: Ask;
  readonly #place: Place;
  readonly #since = new Map<string, number>();

  constructor(ask: Ask, place: Place) {
    this.#ask = ask;
    this.#place = place;
  }

  get left(): string[] {
    return [...this.#since.keys()];
  }

  /** Start on a bucket. */
  async add(name: string, now: number = Date.now()): Promise<void> {
    if (await emptyBucket(this.#ask, this.#place, name)) {
      this.#since.set(name, now);
    }
  }

  /** Delete those that have been at it for this long; what could not be is tried again next time. */
  async settle(ms: number, now: number = Date.now()): Promise<string[]> {
    const problems: string[] = [];
    for (const [name, since] of this.#since) {
      if (now - since < ms) {
        continue;
      }
      try {
        if (await deleteBucket(this.#ask, this.#place, name)) {
          this.#since.delete(name);
        } else {
          // Still being emptied: asked again only after as long once more.
          this.#since.set(name, now);
        }
      } catch (error) {
        problems.push(`${name}: ${errorText(error)}`);
      }
    }
    return problems;
  }
}

/** The ids of what was asked for without an answer that said them, since it may be there. */
async function find(ask: Ask, place: Place, made: Made): Promise<void> {
  const { asked } = made;
  if (asked.kv.size > 0) {
    const namespaces = await everyPage<{ readonly id: string; readonly title: string }>(
      ask,
      `${place.account}/storage/kv/namespaces`,
    );
    for (const { id, title } of namespaces) {
      if (asked.kv.has(title)) {
        made.kv.set(id, title);
      }
    }
    asked.kv.clear();
  }
  if (asked.route !== undefined) {
    const routes = await resultOf<readonly { readonly id: string; readonly pattern: string }[]>(
      ask,
      'GET',
      `${place.zone}/workers/routes`,
    );
    made.route = routes.find(({ pattern }) => pattern === asked.route)?.id;
    asked.route = undefined;
  }
}

/** Delete what an application has; every step is tried, and what failed stays written down in it. */
export async function takeDown(
  ask: Ask,
  place: Place,
  made: Made,
  emptying: Emptying,
): Promise<string[]> {
  const problems: string[] = [];
  const step = async (what: string, run: () => Promise<void>): Promise<void> => {
    try {
      await run();
    } catch (error) {
      problems.push(`${what}: ${errorText(error)}`);
    }
  };
  await step(`what ${made.name} was not answered for`, async () => {
    await find(ask, place, made);
  });
  const { route } = made;
  if (route !== undefined) {
    await step(`the route of ${made.name}`, async () => {
      await deleteRoute(ask, place, route);
      made.route = undefined;
    });
  }
  for (const name of made.scripts) {
    await step(name, async () => {
      await deleteScript(ask, place, name);
      made.scripts.delete(name);
    });
  }
  for (const [id, title] of made.kv) {
    await step(title, async () => {
      await deleteKv(ask, place, id);
      made.kv.delete(id);
    });
  }
  for (const name of made.buckets) {
    await step(name, async () => {
      await emptying.add(name);
      made.buckets.delete(name);
    });
  }
  return problems;
}
