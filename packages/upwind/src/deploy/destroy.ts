import { storageNotice } from '../explain.ts';
import {
  type AccountView,
  type OwnerMark,
  projectWorkersOf,
  readAccount,
  resolveAccount,
  writeOwnerMark,
} from './account.ts';
import type { AgentClient } from './agent-client.ts';
import { openAgent } from './agent-session.ts';
import type { DestroyOptions } from './args.ts';
import { CloudflareApiError, createCloudflareClient } from './cloudflare/client.ts';
import { deleteStaticSite, readStaticSite, STATIC_ASSETS_TAG } from './cloudflare/static-assets.ts';
import {
  deleteBucket,
  deleteD1Database,
  deleteKvNamespace,
  deleteObject,
} from './cloudflare/storage.ts';
import { type AccountScope, deleteScript, listScripts } from './cloudflare/workers.ts';
import { type DeploySettings, readDeploySettings } from './config.ts';
import { type CloudflareCredentials, credentialsName, NO_CREDENTIALS } from './credentials.ts';
import { foreignWorkers, workerRefusal } from './foreign-workers.ts';
import { deploymentOfScript, type ProjectNames, projectNames } from './names.ts';
import { type LockedProject, withProjectLock } from './project-lock.ts';
import { shippedWorkers } from './shipped.ts';
import { recordedStores } from './stores.ts';
import { AGENT_PATHS, OWNER_KEY } from './workers/protocol.ts';
import { worldWorkers } from './workflow-world.ts';

/**
 * `upwind destroy`: everything a deploy made for the project, deleted — its edge first, so the site
 * stops before anything behind it goes, then each deployment's Functions, every file of every
 * deployment, the Workers behind them, and the stores. The runs of the project's workflows go with
 * the World that keeps them, finished or not: with no deployment left there is no code to finish one.
 *
 * Only what the owner mark says is the project's (`account.ts`), and only with `--yes`: a Worker
 * under one of its names that no deploy made stops the run before anything is deleted
 * (`foreignWorkers`), since a deletion takes its Durable Objects and its secrets with it. The stores
 * the application asked for (`deploy.storage`) hold its data, not a deployment's, and are deleted
 * only with `--include-storage`; without it they are listed, and left — and so is the bucket, with
 * the owner mark and nothing else in it: the record of them, which a later deploy takes them up
 * again by, as the project's, and a later destroy deletes them by.
 *
 * Every step is one a second run finds done or does: a Worker or a store that is gone already is
 * passed over, and the owner mark is the last thing in the bucket deleted — written back where the
 * bucket then could not be — so a run stopped half way can be run again on what the mark still says
 * is the project's. What the mark says was about to be made is looked up first, and what of it is
 * on the account is the project's as much as what it says was made.
 *
 * The site `--static-assets` made is a deploy's too, and is deleted before any of that. It has no
 * bucket and no mark: the tag its Worker carries says whose it is (`readStaticSite`), whatever else
 * of the project the account holds.
 */

export interface DestroyIo {
  readonly fetch?: typeof fetch | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly now?: (() => number) | undefined;
}

/** One of the application's stores the mark records, left where it is. */
interface LeftStore {
  /** As the mark names it: its kind and its binding. */
  readonly name: string;
  readonly id: string;
  /** Why it is left, where it was not left by being asked to. */
  readonly why?: string;
}

/** What R2 answers a deletion of a bucket that still holds objects with. */
const BUCKET_NOT_EMPTY = 10_008;
/** What R2 answers everything with, for an account that never enabled it or a token it is not for. */
const FORBIDDEN = 403;

function say(text: string): void {
  console.log(`upwind: ${text}`);
}

/** Every file of every deployment deleted, through the agent, a batch at a time. */
async function purge(agent: AgentClient): Promise<number> {
  let deleted = 0;
  for (;;) {
    const response = await agent.call('POST', AGENT_PATHS.purge);
    const answer = (await response?.json()) as
      | { readonly deleted?: number; readonly more?: boolean }
      | undefined;
    if (answer?.deleted === undefined) {
      throw new Error('the deploy agent did not say what it deleted');
    }
    deleted += answer.deleted;
    if (answer.more !== true) {
      return deleted;
    }
  }
}

/** Every deployment's Functions on the account, by their names. */
function functionsOf(names: ProjectNames, account: AccountView): readonly string[] {
  return account.projectWorkers.filter(
    (name) => deploymentOfScript(names.project, name) !== undefined,
  );
}

/**
 * The project's Workers, the edge first and the agent, which empties the bucket, last; the two its
 * workflows run on only where the project has them, since a Worker of either name may be another's.
 */
function workersOf(names: ProjectNames, account: AccountView): readonly string[] {
  const world = worldWorkers(names).filter((name) => account.projectWorkers.includes(name));
  return [
    names.edge,
    ...functionsOf(names, account),
    ...world,
    names.cacheRead,
    names.prefetch,
    names.cache,
  ];
}

async function emptyBucket(
  scope: AccountScope,
  names: ProjectNames,
  account: AccountView & { readonly subdomain: string },
  io: DestroyIo,
): Promise<void> {
  const scripts = await shippedWorkers();
  const session = await openAgent({
    scope,
    names,
    // The bucket alone: emptying it is all a destroy asks of the agent, and the edge's namespace may
    // be gone already, deleted by a destroy that stopped after it.
    stores: { bucket: names.artifactsBucket, edgeState: undefined },
    script: scripts.agent,
    subdomain: account.subdomain,
    mode: 'destroy',
    seeds: [],
    retires: [],
    existing: new Set(account.projectWorkers),
    // Gone by now (`workersOf`), and nothing a destroy asks of the agent reaches either.
    withCache: false,
    withWorld: false,
    fetch: io.fetch,
    sleep: io.sleep,
    now: io.now,
  });
  try {
    say(`emptied ${names.artifactsBucket} of ${String(await purge(session.client))} objects`);
  } catch (error) {
    // The agent, which goes next where the bucket was emptied, goes all the same: a destroy that
    // stops leaves none on the account that would still delete.
    await session.close();
    throw error;
  }
}

/** The application's stores, deleted where asked to, and listed where not. */
async function applicationStores(
  scope: AccountScope,
  recorded: Readonly<Record<string, string>>,
  includeStorage: boolean,
): Promise<LeftStore[]> {
  const left: LeftStore[] = [];
  const made = Object.entries(recorded).filter(([name]) => /^(?:kv|d1|r2):/u.test(name));
  for (const [name, id] of made) {
    if (!includeStorage) {
      left.push({ name, id });
      continue;
    }
    if (name.startsWith('kv:')) {
      await deleteKvNamespace(scope, id);
    } else if (name.startsWith('d1:')) {
      await deleteD1Database(scope, id);
    } else {
      try {
        await deleteBucket(scope, id);
      } catch (error) {
        if (error instanceof CloudflareApiError && error.codes.includes(BUCKET_NOT_EMPTY)) {
          left.push({ name, id, why: 'which still holds objects: empty it, and run this again' });
          continue;
        }
        throw error;
      }
    }
    say(`deleted ${name}`);
  }
  return left;
}

/** Why nothing of the account may be destroyed; nothing where it may. */
async function refusalOf(
  scope: AccountScope,
  names: ProjectNames,
  account: AccountView,
): Promise<string | undefined> {
  const { bucket, subdomain } = account;
  if (bucket === undefined) {
    return account.projectWorkers.length > 0
      ? `the account has Workers named for ${names.project} and no ${names.artifactsBucket} saying they are its; delete them by hand if they are`
      : undefined;
  }
  if (account.owner?.project !== names.project) {
    return `${names.artifactsBucket} was not made by upwind deploy for ${names.project}, so nothing of it is destroyed`;
  }
  // The account's view asks whose the Workers a project keeps are, and not each deployment's.
  const foreign = await foreignWorkers(scope, functionsOf(names, account));
  const refusals = [...account.refusals, ...foreign.map((worker) => workerRefusal(names, worker))];
  if (refusals.length > 0) {
    return `nothing is destroyed: ${refusals.join('; ')}`;
  }
  return subdomain === undefined
    ? "the account has no workers.dev subdomain, where the agent that empties the bucket is reached; choose one in Cloudflare's settings for Workers"
    : undefined;
}

/**
 * The bucket deleted, its owner mark last — or, where the application's storage is left, kept with
 * the mark as the record of it: without that, a later deploy would refuse the project's own storage
 * as somebody else's.
 *
 * A bucket that cannot be deleted once its mark is gone has the mark written back, as it stood: a
 * bucket left without one is one no later destroy would touch.
 */
async function settleBucket(
  scope: AccountScope,
  names: ProjectNames,
  input: { readonly left: readonly LeftStore[]; readonly mark: OwnerMark },
): Promise<void> {
  const { left, mark } = input;
  if (left.length === 0) {
    await deleteObject(scope, names.artifactsBucket, OWNER_KEY);
    try {
      await deleteBucket(scope, names.artifactsBucket);
    } catch (error) {
      try {
        await writeOwnerMark(scope, names.artifactsBucket, mark);
      } catch (error_) {
        const why = error instanceof Error ? error.message : String(error);
        throw new Error(
          `${names.artifactsBucket} could not be deleted (${why}), and its owner mark could not be written back: it holds nothing of the project's now — delete it by hand`,
          { cause: error_ },
        );
      }
      throw error;
    }
    return;
  }
  // Whose the project is stays with the record: the storage left is that package's still.
  await writeOwnerMark(scope, names.artifactsBucket, {
    ...mark,
    made: Object.fromEntries(left.map((store) => [store.name, store.id])),
    pending: [],
  });
}

/** Delete what the account holds of the project; what is left of the application's storage. */
async function destroyAll(
  scope: AccountScope,
  names: ProjectNames,
  account: AccountView,
  input: { readonly options: DestroyOptions; readonly io: DestroyIo },
): Promise<LeftStore[]> {
  if (account.bucket === undefined || account.owner === undefined) {
    return [];
  }
  const mark = account.owner;
  // Read before anything is deleted: the stores a stopped deploy made and never recorded.
  const recorded = await recordedStores(scope, names, mark);
  for (const name of workersOf(names, account)) {
    // `force`: a Worker another binds is deleted all the same, its Durable Objects with it.
    await deleteScript(scope, name, { force: true });
  }
  const { subdomain } = account;
  if (subdomain !== undefined) {
    await emptyBucket(scope, names, { ...account, subdomain }, input.io);
  }
  await deleteScript(scope, names.agent, { force: true });
  for (const title of [names.edgeStateTitle, names.cacheStateTitle]) {
    const id = recorded[title];
    if (id !== undefined) {
      await deleteKvNamespace(scope, id);
    }
  }
  const left = await applicationStores(scope, recorded, input.options.includeStorage);
  await settleBucket(scope, names, {
    left,
    mark: { ...mark, made: recorded, pending: [] },
  });
  return left;
}

/**
 * The static site deleted, where the account has one a deploy made; whether it had one. A Worker of its
 * name without the tag is somebody else's: it is left, and said to be.
 */
async function destroyStaticSite(scope: AccountScope, names: ProjectNames): Promise<boolean> {
  const site = await readStaticSite(scope, names.staticSite);
  if (site?.ours === false) {
    say(
      `left ${names.staticSite} as it is: it does not carry the tag ${STATIC_ASSETS_TAG}, so it is not one a deploy of ${names.project} made`,
    );
  }
  if (site?.ours !== true) {
    return false;
  }
  await deleteStaticSite(scope, site.id);
  say(`deleted ${names.staticSite}, the static site`);
  return true;
}

/**
 * The static site deleted from an account whose R2 is not this token's to use, which no lock can be
 * taken on; what the command exits with, or nothing where there is no such site. A static site needs
 * no R2, so the account may never have enabled it, and its own tag says whose it is.
 *
 * Everything else of a project is kept beside its bucket, whose mark is all that says a Worker is
 * the project's. So with none of its names taken, the site is all there is that this token can know
 * of; and where one is, by the project or by somebody else, it is left, and the project is not said
 * to be destroyed. Nor is it where the application's storage was to go too: a project may have that
 * and no Worker, and the record of it is in the bucket.
 */
async function destroyWithoutR2(
  scope: AccountScope,
  names: ProjectNames,
  input: { readonly refused: string; readonly includeStorage: boolean },
): Promise<number | undefined> {
  const { refused, includeStorage } = input;
  const others = projectWorkersOf(names, await listScripts(scope));
  if (!(await destroyStaticSite(scope, names))) {
    return undefined;
  }
  if (others.length > 0) {
    console.error(
      `upwind: left ${others.join(', ')}: only ${names.artifactsBucket}, in R2, says whether a deploy of ${names.project} made them, and it could not be read: ${refused}`,
    );
  }
  if (includeStorage) {
    console.error(
      `upwind: deleted none of the application's storage: only ${names.artifactsBucket}, in R2, says what a deploy of ${names.project} made of it, and it could not be read: ${refused}`,
    );
  }
  if (includeStorage || others.length > 0) {
    return 1;
  }
  say(
    `nothing else of ${names.project} was found, and R2, which only a deploy without --static-assets uses, was not looked in: ${refused}`,
  );
  return 0;
}

/** What R2 refused a lock with, where that is what stopped it: nothing was made to hold. */
function refusedLock(error: unknown): CloudflareApiError | undefined {
  const cause = error instanceof Error ? error.cause : undefined;
  return cause instanceof CloudflareApiError && cause.status === FORBIDDEN ? cause : undefined;
}

/** Everything of the project deleted, with its lock held; what the command exits with. */
async function destroyProject(
  held: LockedProject,
  names: ProjectNames,
  settings: DeploySettings,
  input: { readonly options: DestroyOptions; readonly io: DestroyIo },
): Promise<number> {
  const { options, io } = input;
  const { scope } = held;
  const account = await readAccount(scope, names, settings, { destroy: true });
  const refused = await refusalOf(scope, names, account);
  if (refused !== undefined) {
    console.error(`upwind: ${refused}`);
    return 1;
  }
  if (account.takenOver !== undefined) say(account.takenOver);
  await destroyStaticSite(scope, names);
  const left = await destroyAll(scope, names, account, {
    options,
    io: { ...io, fetch: held.fetch },
  });
  say(`destroyed ${names.project}`);
  if (left.length > 0) {
    say(
      `the application's storage is left as it is, and ${names.artifactsBucket} with the record of it (--include-storage deletes them):`,
    );
    for (const store of left) {
      const why = store.why === undefined ? '' : `, ${store.why}`;
      console.log(`  ${store.name} (${store.id})${why}`);
    }
  }
  return 0;
}

/** Delete everything a deploy made for the project; what the command exits with. */
export async function runDestroy(
  options: DestroyOptions,
  credentials: CloudflareCredentials | undefined,
  io: DestroyIo = {},
): Promise<number> {
  if (!options.yes) {
    console.error(
      'upwind: Nothing was deleted. This would remove the live site, all deployments, their files and every workflow run.\n' +
        `        ${storageNotice(options.includeStorage)}\n        To confirm, run it with --yes.`,
    );
    return 1;
  }
  if (credentials === undefined) {
    console.error(
      `upwind: destroy reaches the account with CLOUDFLARE_API_TOKEN or a cf or wrangler login, and ${NO_CREDENTIALS}`,
    );
    return 1;
  }
  const settings = await readDeploySettings(options.projectDir);
  const names = projectNames(settings.project);
  const { fetch, now, sleep } = io;
  const client = createCloudflareClient({ apiToken: credentials.apiToken, fetch, now, sleep });
  const accountScope = {
    client,
    accountId: await resolveAccount(client, credentials.accountId, credentialsName(credentials)),
  };
  const lock = { taken: false };
  try {
    return await withProjectLock(
      accountScope,
      names,
      (held) => {
        lock.taken = true;
        return destroyProject(held, names, settings, { options, io });
      },
      { fetch: io.fetch },
    );
  } catch (error) {
    const refused = lock.taken ? undefined : refusedLock(error);
    const code =
      refused === undefined
        ? undefined
        : await destroyWithoutR2(accountScope, names, {
            refused: refused.message,
            includeStorage: options.includeStorage,
          });
    if (code === undefined) {
      throw error;
    }
    return code;
  }
}
