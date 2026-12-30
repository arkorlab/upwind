import { type CloudflareClient, listPages } from './cloudflare/client.ts';
import {
  getBucket,
  getObject,
  type KvNamespace,
  listKvNamespaces,
  putObject,
  type R2Bucket,
} from './cloudflare/storage.ts';
import {
  type AccountScope,
  accountSubdomain,
  getVersion,
  listDeployments,
  listScripts,
  type ScriptSummary,
} from './cloudflare/workers.ts';
import type { DeploySettings } from './config.ts';
import { deploymentOfTag } from './edge-version.ts';
import { foreignWorkers, workerRefusal } from './foreign-workers.ts';
import { deploymentOfScript, type ProjectNames } from './names.ts';
import { OWNER_KEY } from './workers/protocol.ts';

/**
 * What a deploy reads of the account before it changes anything on it: which account it is, where
 * `workers.dev` puts it, how many Workers it already holds, and whether what this project would
 * make there is already there — and is this project's.
 *
 * Whether it is the project's is the question that matters. Every name a deploy uses is made of the
 * project's name, and another project, or another tool, may have used the same names first: a
 * bucket called `<project>-artifacts` that a deploy did not make is not one it may write into, let
 * alone empty. So the bucket holds a mark the deploy wrote when it made it (`OWNER_KEY`), naming the
 * project, and everything else is trusted only alongside that mark. A Worker is trusted by what was
 * uploaded to it besides (`foreignWorkers`), since the mark can outlast the project's own.
 *
 * And the project may be another package's. A project no configuration names is named after its
 * package with the scope dropped, so `@acme/web` and `@other/web` are both `web`, and the second
 * would take the first one's place, its storage with it. The mark names the package too, the whole of
 * its name, and a package it does not name goes on only where `deploy.name` says that the project is
 * the one it means (`deployedByAnother`).
 */

// The object in the artifacts bucket that says whose the bucket is, and what else was made with it.
export { OWNER_KEY } from './workers/protocol.ts';
const OWNER_VERSION = 1;

/** What the owner mark says. */
export interface OwnerMark {
  readonly v: typeof OWNER_VERSION;
  readonly project: string;
  /**
   * The package the project was made for, or was last deployed by, as its `package.json` names it;
   * `''` for one without a name. A mark written by upwind 0.8.0 or before says none, and nor does
   * one such a version wrote again: any package may go on with its project, and the next deploy
   * writes which one it was.
   */
  readonly package?: string | undefined;
  /** KV namespace ids, by title, and the ids of the storage made for the application. */
  readonly made: Readonly<Record<string, string>>;
  /**
   * What a deploy was about to make when it wrote the mark, named as `made` names it: written down
   * before each is made, so that one a run made and could not record is known as the project's
   * still, and is taken up by the next run rather than refused as somebody else's.
   */
  readonly pending: readonly string[];
}

/** A version the edge gives a share of its traffic to. */
export interface LiveShare {
  readonly versionId: string;
  readonly percentage: number;
  /** What the deploy that uploaded the version tagged it with; nothing where none did. */
  readonly deploymentId: string | undefined;
}

export interface AccountView {
  readonly accountId: string;
  /** The account's `workers.dev` subdomain; nothing for an account that has not chosen one. */
  readonly subdomain: string | undefined;
  /** Every Worker on the account, the project's included. */
  readonly workers: number;
  /** The project's own Workers already there: its edge, cache, agent and the like, and its Functions. */
  readonly projectWorkers: readonly string[];
  readonly edgeState: readonly KvNamespace[];
  readonly cacheState: readonly KvNamespace[];
  readonly bucket: R2Bucket | undefined;
  readonly owner: OwnerMark | undefined;
  /** What the edge serves now; nothing before a first deploy. */
  readonly live: { readonly versions: readonly LiveShare[] } | undefined;
  /**
   * Why what is on the account under the project's names is not this package's to change, by any
   * command: a deploy, a rollback and a destroy are all refused by these.
   */
  readonly refusals: readonly string[];
  /** Said where this package goes on with a project another one deployed last, as it may by name. */
  readonly takenOver: string | undefined;
  /** Every reason a deploy to this account would be refused, `refusals` among them. */
  readonly problems: readonly string[];
}

interface AccountSummary {
  readonly id: string;
  readonly name?: string;
}

/**
 * The account to deploy to: the one named, or the only one the token can see. `holder` is what the
 * token is called where none or several are seen: the API token, or the login it is of.
 */
export async function resolveAccount(
  client: CloudflareClient,
  named: string | undefined,
  holder = 'the API token',
): Promise<string> {
  if (named !== undefined) {
    return named;
  }
  const accounts = await listPages<AccountSummary>(client, '/accounts', { perPage: 50 });
  const [only] = accounts;
  if (only === undefined || accounts.length > 1) {
    throw new Error(
      accounts.length === 0
        ? `${holder} reaches no account; give it access to the one to deploy to`
        : `${holder} reaches ${accounts.length} accounts; name one in CLOUDFLARE_ACCOUNT_ID`,
    );
  }
  return only.id;
}

/** The strings of a list; none for anything else. */
function stringsOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function ownerOf(bytes: Uint8Array | undefined): OwnerMark | undefined {
  if (bytes === undefined) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'v' in parsed &&
      parsed.v === OWNER_VERSION &&
      'project' in parsed &&
      typeof parsed.project === 'string' &&
      'made' in parsed &&
      typeof parsed.made === 'object' &&
      parsed.made !== null
    ) {
      const made: Record<string, string> = {};
      for (const [key, value] of Object.entries(parsed.made)) {
        if (typeof value === 'string') {
          made[key] = value;
        }
      }
      const pending = 'pending' in parsed ? stringsOf(parsed.pending) : [];
      return {
        v: OWNER_VERSION,
        project: parsed.project,
        ...('package' in parsed &&
          typeof parsed.package === 'string' && { package: parsed.package }),
        made,
        pending,
      };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** Write the owner mark, whole. */
export async function writeOwnerMark(
  scope: AccountScope,
  bucket: string,
  mark: OwnerMark,
): Promise<void> {
  await putObject(scope, bucket, {
    key: OWNER_KEY,
    body: new TextEncoder().encode(`${JSON.stringify(mark, undefined, 2)}\n`),
    contentType: 'application/json',
  });
}

/**
 * Write in the owner mark which package the project was deployed by, where it says another or none.
 * Read again first: the run may have written the mark since it read the account.
 */
export async function recordPackage(
  scope: AccountScope,
  bucket: string,
  packageName: string,
): Promise<void> {
  const mark = ownerOf(await getObject(scope, bucket, OWNER_KEY));
  if (mark !== undefined && mark.package !== packageName) {
    await writeOwnerMark(scope, bucket, { ...mark, package: packageName });
  }
}

/**
 * Why the bucket of the project's name is not the project's, or nothing where it is.
 *
 * A bucket with no mark in it was not made by a deploy of the project — or was, by one that stopped
 * between making it and marking it, which leaves it empty. Either way it is not taken up: whether it
 * is that empty bucket is the person's to say, and deleting it is theirs to do.
 */
export function bucketRefusal(
  names: ProjectNames,
  owner: OwnerMark | undefined,
): string | undefined {
  const refused = `the bucket ${names.artifactsBucket} is already on the account, and was not made by upwind deploy for ${names.project}`;
  if (owner === undefined) {
    return `${refused}: it holds no owner mark. If a deploy of ${names.project} stopped as it made the bucket, the bucket holds nothing; delete it, and run again. Otherwise, choose another deploy.name`;
  }
  return owner.project === names.project
    ? undefined
    : `${refused} but for ${owner.project}; choose another deploy.name`;
}

/** Whether the mark says the project made, or was making, what it calls by that name and id. */
export function markOwns(mark: OwnerMark | undefined, name: string, id: string): boolean {
  return mark !== undefined && (mark.made[name] === id || mark.pending.includes(name));
}

function fixedWorkers(names: ProjectNames): Set<string> {
  return new Set([names.agent, names.cache, names.cacheRead, names.edge, names.prefetch]);
}

/** Which of an account's Workers a standard deploy made for the project, by their names alone. */
export function projectWorkersOf(
  names: ProjectNames,
  scripts: readonly ScriptSummary[],
  own = fixedWorkers(names),
  world?: ReadonlySet<string>,
): readonly string[] {
  return scripts
    .map((script) => script.id)
    .filter((id) => {
      return (
        own.has(id) ||
        world?.has(id) === true ||
        deploymentOfScript(names.project, id) !== undefined
      );
    });
}

/** Whose command it is: the package, and whether its configuration names the project. */
export type Deployer = Pick<DeploySettings, 'file' | 'named' | 'packageName'>;

/** A package, as a message names it. */
function packageCalled(name: string): string {
  return name === '' ? 'a package without a name' : `the package ${name}`;
}

/**
 * What there is to say where the mark names another package than this one: a refusal, or, where
 * the configuration names the project, whose the project was; nothing where there is no other.
 *
 * Which package a project belongs to is asked only where the project's name came from the package's.
 * A configuration that names the project has said which one it means, as that of a package renamed
 * since it was deployed has to, and as those of several packages of one project may.
 */
function deployedByAnother(
  names: ProjectNames,
  owner: OwnerMark | undefined,
  by: Deployer,
): Pick<AccountView, 'refusals' | 'takenOver'> {
  const other = owner?.package;
  // A mark that is another project's says nothing of this one: `bucketRefusal` refuses by it.
  if (other === undefined || other === by.packageName || owner?.project !== names.project) {
    return { refusals: [], takenOver: undefined };
  }
  const whose = `${names.project} was last deployed by ${packageCalled(other)}, and this is ${packageCalled(by.packageName)}`;
  if (by.named) {
    return { refusals: [], takenOver: `${whose}: deploy.name says it is the same project` };
  }
  const refused = `the project ${whose}, whose name comes to the same project name; set deploy.name in ${by.file ?? 'upwind.config.ts'}: to another name, to make this package a project of its own, or to '${names.project}', to go on with that project, as after renaming its package`;
  return { refusals: [refused], takenOver: undefined };
}

/** What the edge serves, and which deployment each version of it is; nothing where it serves none. */
async function liveOf(scope: AccountScope, edge: string): Promise<AccountView['live']> {
  const live = (await listDeployments(scope, edge))?.[0];
  if (live === undefined) {
    return undefined;
  }
  const versions = live.versions.map(async (share): Promise<LiveShare> => {
    const version = await getVersion(scope, edge, share.version_id);
    return {
      versionId: share.version_id,
      percentage: share.percentage,
      deploymentId: deploymentOfTag(version.annotations?.['workers/tag']),
    };
  });
  return { versions: await Promise.all(versions) };
}

async function inventoryOf(scope: AccountScope, names: ProjectNames, destroy: boolean) {
  const [subdomain, scripts, listed, bucket] = await Promise.all([
    accountSubdomain(scope),
    listScripts(scope),
    destroy ? undefined : listKvNamespaces(scope),
    getBucket(scope, names.artifactsBucket),
  ]);
  // Without the bucket there is no ownership record authorizing destroy to touch KV.
  // A static site has no bucket and its token need not be able to list namespaces.
  const namespaces = listed ?? (bucket === undefined ? [] : await listKvNamespaces(scope));
  return { subdomain, scripts, namespaces, bucket };
}

/** Read the account, changing nothing on it. */
export async function readAccount(
  scope: AccountScope,
  names: ProjectNames,
  by: Deployer,
  // Whether the deploy it is read for has workflows to run, and so Workers of their names to make.
  wants: { readonly workflows?: boolean; readonly destroy?: boolean } = {},
): Promise<AccountView> {
  const { subdomain, scripts, namespaces, bucket } = await inventoryOf(
    scope,
    names,
    wants.destroy === true,
  );
  const own = fixedWorkers(names);
  const world = new Set([names.workflow, names.workflowDispatch]);
  const named = projectWorkersOf(names, scripts, own, world);
  const [mark, live, untagged] = await Promise.all([
    bucket === undefined ? undefined : getObject(scope, names.artifactsBucket, OWNER_KEY),
    named.includes(names.edge) ? liveOf(scope, names.edge) : undefined,
    // Without the bucket none of them is taken for the project's, whoever made it.
    bucket === undefined
      ? undefined
      : foreignWorkers(
          scope,
          named.filter((id) => own.has(id) || world.has(id)),
        ),
  ]);
  const owner = ownerOf(mark);
  // A project is given a World with its first build that uses workflows, and until then a Worker of
  // either of its names is the application's own business.
  const passedOver = new Set(
    wants.workflows === true ? [] : (untagged ?? named).filter((id) => world.has(id)),
  );
  const projectWorkers = named.filter((id) => !passedOver.has(id));
  const foreign = (untagged ?? []).filter((id) => !passedOver.has(id));
  const edgeState = namespaces.filter((namespace) => namespace.title === names.edgeStateTitle);
  const cacheState = namespaces.filter((namespace) => namespace.title === names.cacheStateTitle);
  const { refusals: ofPackage, takenOver } = deployedByAnother(names, owner, by);
  const refusals = [...ofPackage, ...foreign.map((worker) => workerRefusal(names, worker))];
  const problems: string[] = [...refusals];
  if (subdomain === undefined) {
    // Where a deploy reaches the Worker it stages a build through, whether or not the edge is
    // reached there as well.
    problems.push(
      "the account has no workers.dev subdomain, where a deploy reaches the Worker it stages a build through; choose one in Cloudflare's settings for Workers",
    );
  }
  const refused = bucket === undefined ? undefined : bucketRefusal(names, owner);
  if (refused !== undefined) {
    problems.push(refused);
  }
  for (const [title, found] of [
    [names.edgeStateTitle, edgeState],
    [names.cacheStateTitle, cacheState],
  ] as const) {
    if (found.length > 1) {
      problems.push(
        `the account has ${found.length} KV namespaces titled ${title}, and a deploy uses one`,
      );
    }
    const [namespace] = found;
    if (namespace !== undefined && !markOwns(owner, title, namespace.id)) {
      problems.push(
        `the KV namespace ${title} is already on the account, and was not made by upwind deploy for ${names.project}`,
      );
    }
  }
  if (bucket === undefined && projectWorkers.length > 0) {
    problems.push(
      `the account has Workers named for ${names.project} (${projectWorkers.join(', ')}) and no ${names.artifactsBucket}; they were not made by upwind deploy, or not all of what it made is still there`,
    );
  }
  return {
    accountId: scope.accountId,
    subdomain,
    workers: scripts.length,
    projectWorkers,
    edgeState,
    cacheState,
    bucket,
    owner,
    live,
    refusals,
    takenOver,
    problems,
  };
}
