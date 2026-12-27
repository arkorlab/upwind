import { type Ask, everyBucket, everyPage, resultOf } from './cloudflare.ts';
import { type AppName, appOf, appOfRoute, mayDelete, type Reach } from './names.ts';
import {
  deleteBucket,
  deleteKv,
  deleteRoute,
  deleteScript,
  emptyBucket,
  errorText,
  type Place,
} from './teardown.ts';

/**
 * What the account holds of this tool's, and its deletion: what a run left behind where a job was
 * cut off, or what one of a day ago or more did.
 *
 * Everything the account holds is listed, and nothing of it is touched but what `names.ts` says is
 * this tool's to delete.
 */

/** Something on the account this tool made, and what deletes it. */
export interface Found {
  readonly what: string;
  readonly app: AppName;
  readonly kind: 'route' | 'script' | 'kv' | 'bucket';
  /** Its name, or its id where that is what it is deleted by. */
  readonly key: string;
}

export interface Survey {
  /** Everything on the account and in the zone, this tool's or not. */
  readonly scripts: number;
  readonly routes: number;
  readonly found: readonly Found[];
}

/** The account's `workers.dev` name and the zone's id, which everything else starts from. */
export async function readPlace(
  ask: Ask,
  account: string,
  domain: string,
): Promise<{ readonly place: Place; readonly zone: string; readonly subdomain: string }> {
  const zones = await resultOf<
    readonly {
      readonly id: string;
      readonly name: string;
      readonly account?: { readonly id?: string };
    }[]
  >(ask, 'GET', '/zones', { query: new URLSearchParams({ name: domain, 'account.id': account }) });
  const zone = zones.find(({ name, account: owner }) => name === domain && owner?.id === account);
  if (zone === undefined) {
    throw new Error(
      'DEPLOY_TESTS_DOMAIN is not a zone of this account, or the token may not read it',
    );
  }
  const path = `/accounts/${account}`;
  const { subdomain } = await resultOf<{ readonly subdomain?: string }>(
    ask,
    'GET',
    `${path}/workers/subdomain`,
  );
  if (subdomain === undefined || subdomain === '') {
    throw new Error(
      'the account has no workers.dev subdomain, which upwind and OpenNext deploy by',
    );
  }
  return { place: { account: path, zone: `/zones/${zone.id}` }, zone: zone.id, subdomain };
}

export async function survey(ask: Ask, place: Place, domain: string): Promise<Survey> {
  const scripts = await resultOf<readonly { readonly id: string }[]>(
    ask,
    'GET',
    `${place.account}/workers/scripts`,
  );
  const namespaces = await everyPage<{ readonly id: string; readonly title: string }>(
    ask,
    `${place.account}/storage/kv/namespaces`,
  );
  const buckets = await everyBucket(ask, place.account);
  const routes = await resultOf<readonly { readonly id: string; readonly pattern: string }[]>(
    ask,
    'GET',
    `${place.zone}/workers/routes`,
  );
  const found: Found[] = [];
  const add = (kind: Found['kind'], what: string, key: string, app: AppName | undefined): void => {
    if (app !== undefined) {
      found.push({ kind, what, key, app });
    }
  };
  // Routes first: what is served goes before what serves it.
  for (const { id, pattern } of routes) {
    add('route', pattern, id, appOfRoute(pattern, domain));
  }
  for (const { id } of scripts) {
    add('script', id, id, appOf('script', id));
  }
  for (const { id, title } of namespaces) {
    add('kv', title, id, appOf('kv', title));
  }
  for (const { name } of buckets) {
    add('bucket', name, name, appOf('bucket', name));
  }
  return { scripts: scripts.length, routes: routes.length, found };
}

export interface ClearOptions {
  readonly ask: Ask;
  readonly place: Place;
  readonly domain: string;
  readonly reach: Reach;
  readonly log: (line: string) => void;
  /** How long a bucket is given to empty, and what waits that long. */
  readonly emptyingMs: number;
  readonly wait: (ms: number) => Promise<unknown>;
}

async function remove(ask: Ask, place: Place, item: Found): Promise<void> {
  switch (item.kind) {
    case 'route': {
      await deleteRoute(ask, place, item.key);
      return;
    }
    case 'script': {
      await deleteScript(ask, place, item.key);
      return;
    }
    case 'kv': {
      await deleteKv(ask, place, item.key);
      return;
    }
    case 'bucket': {
      await emptyBucket(ask, place, item.key);
    }
  }
}

/** How often a bucket that is still being emptied is asked for again. */
const BUCKET_ROUNDS = 20;

/** Delete what may be; what of it is still there, read afresh from the account. */
export async function clear(options: ClearOptions): Promise<readonly Found[]> {
  const { ask, place, domain, reach, log } = options;
  const mine = (items: readonly Found[]): readonly Found[] =>
    items.filter(({ app }) => mayDelete(app, reach));
  const before = await survey(ask, place, domain);
  const targets = mine(before.found);
  log(
    `${String(before.scripts)} Worker(s) and ${String(before.routes)} route(s) are there; ${String(targets.length)} thing(s) are this suite's to delete`,
  );
  if (targets.length === 0) {
    return [];
  }
  for (const item of targets) {
    try {
      await remove(ask, place, item);
      log(`deleted ${item.kind} ${item.what}`);
    } catch (error) {
      log(`could not delete ${item.kind} ${item.what}: ${errorText(error)}`);
    }
  }
  let buckets = targets.filter(({ kind }) => kind === 'bucket');
  for (let round = 0; round < BUCKET_ROUNDS && buckets.length > 0; round += 1) {
    await options.wait(options.emptyingMs);
    const left: Found[] = [];
    for (const bucket of buckets) {
      try {
        if (!(await deleteBucket(ask, place, bucket.key))) {
          left.push(bucket);
        }
      } catch (error) {
        log(`could not delete bucket ${bucket.what}: ${errorText(error)}`);
        left.push(bucket);
      }
    }
    buckets = left;
  }
  return mine((await survey(ask, place, domain)).found);
}
