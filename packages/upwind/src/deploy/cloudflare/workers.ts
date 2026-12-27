import {
  type CloudflareClient,
  isLastPage,
  type RequestOptions,
  unlessMissing,
  UPLOAD_TIMEOUT_MS,
} from './client.ts';

/**
 * The Workers operations a deploy uses, on one account.
 *
 * A Worker has *versions* — each upload of its code and bindings — and a *deployment*, which says
 * which versions take its traffic and in what shares. `PUT …/scripts/<name>` uploads a version and
 * deploys it at once, and is the only upload that creates a Worker with code; `POST
 * …/scripts/<name>/versions` uploads one that takes no traffic until a deployment says so. A
 * deploy needs both: the second for the edge, whose new version is checked before it is made the
 * live one, and the first for whatever has no traffic to protect.
 */

export interface AccountScope {
  readonly client: CloudflareClient;
  readonly accountId: string;
}

function account(scope: AccountScope): string {
  return `/accounts/${encodeURIComponent(scope.accountId)}`;
}

function script(scope: AccountScope, name: string): string {
  return `${account(scope)}/workers/scripts/${encodeURIComponent(name)}`;
}

/** The account's `workers.dev` subdomain, or nothing when it has not chosen one. */
export async function accountSubdomain(scope: AccountScope): Promise<string | undefined> {
  const answer = await unlessMissing(
    scope.client.request<{ readonly subdomain?: string }>(
      'GET',
      `${account(scope)}/workers/subdomain`,
    ),
  );
  const subdomain = answer?.result.subdomain;
  return subdomain === undefined || subdomain === '' ? undefined : subdomain;
}

/** One of the account's Workers, as the list of them says. */
export interface ScriptSummary {
  readonly id: string;
  readonly created_on?: string;
  readonly modified_on?: string;
}

export async function listScripts(scope: AccountScope): Promise<readonly ScriptSummary[]> {
  const answer = await scope.client.request<readonly ScriptSummary[]>(
    'GET',
    `${account(scope)}/workers/scripts`,
  );
  return answer.result;
}

/** Whether a Worker answers on `workers.dev`, and whether each of its versions does at a URL of its own. */
export interface ScriptSubdomain {
  readonly enabled: boolean;
  readonly previews_enabled: boolean;
}

/**
 * A Worker with no code yet, reachable only as said: what a deploy makes before it uploads a
 * Function, so that the Function is never on `workers.dev`, not even between its upload and a
 * change of setting.
 */
export async function createWorker(
  scope: AccountScope,
  name: string,
  subdomain: ScriptSubdomain,
): Promise<void> {
  await scope.client.request('POST', `${account(scope)}/workers/workers`, {
    body: { name, subdomain },
  });
}

/**
 * When a Worker was last deployed; nothing for one that never was, as one made with no code is until
 * its first upload, and for one that is not there.
 */
export async function lastDeployed(scope: AccountScope, name: string): Promise<string | undefined> {
  const answer = await unlessMissing(
    scope.client.request<{ readonly deployed_on?: string | null }>(
      'GET',
      `${account(scope)}/workers/workers/${encodeURIComponent(name)}`,
    ),
  );
  return answer?.result.deployed_on ?? undefined;
}

/** Upload a version and deploy it at once; creates the Worker where there is none. */
export async function putScript(
  scope: AccountScope,
  name: string,
  form: FormData,
  options: Pick<RequestOptions, 'staged'> = {},
): Promise<void> {
  await scope.client.request('PUT', script(scope, name), {
    ...options,
    body: form,
    timeoutMs: UPLOAD_TIMEOUT_MS,
    repeatable: true,
  });
}

/** A version of a Worker, as an upload or a listing of them answers. */
export interface WorkerVersion {
  readonly id: string;
  readonly number?: number;
  readonly annotations?: Readonly<Record<string, string>>;
  readonly metadata?: {
    readonly created_on?: string;
    readonly source?: string;
  };
  /** What the version was uploaded with; in the answer for one version, not in a listing. */
  readonly resources?: {
    readonly bindings?: readonly {
      readonly type: string;
      readonly name: string;
      readonly text?: string;
    }[];
  };
}

/** Upload a version that takes no traffic until a deployment gives it some. */
export async function uploadVersion(
  scope: AccountScope,
  name: string,
  form: FormData,
): Promise<WorkerVersion> {
  const answer = await scope.client.request<WorkerVersion>(
    'POST',
    `${script(scope, name)}/versions`,
    {
      body: form,
      timeoutMs: UPLOAD_TIMEOUT_MS,
    },
  );
  return answer.result;
}

/**
 * A Worker's versions a deployment of it can choose among, newest first: the newest hundred, which
 * Cloudflare answers whole, whatever page is asked for.
 */
export async function listVersions(
  scope: AccountScope,
  name: string,
): Promise<readonly WorkerVersion[]> {
  const answer = await scope.client.request<{ readonly items?: readonly WorkerVersion[] }>(
    'GET',
    `${script(scope, name)}/versions`,
    { query: { deployable: true } },
  );
  return answer.result.items ?? [];
}

/** A listing of versions or of deployments is asked for this many a page: the most one holds. */
const PAGE = 100;
/**
 * And no more than this many pages of it are read: a Worker's oldest versions, and what served
 * before the newest thousand deployments, are of no deployment's use.
 */
const MAX_PAGES = 10;

/**
 * What a Worker lists under `key`, newest first and each once, up to `PAGE` × `MAX_PAGES` of it.
 * Asked for no page, Cloudflare answers with the newest ten alone: a deployment that served before
 * those would be taken for one that never did, and be cleaned up before one that failed its checks.
 */
async function newestFirst<T extends { readonly id: string }>(
  scope: AccountScope,
  path: string,
  key: 'deployments' | 'items',
): Promise<readonly T[]> {
  const listed = new Map<string, T>();
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const answer = await scope.client.request<{
      readonly deployments?: readonly T[];
      readonly items?: readonly T[];
    }>('GET', path, { query: { page, per_page: PAGE } });
    const items = answer.result[key] ?? [];
    const before = listed.size;
    // One made since the page before was read moves the rest on, so that this begins with its last.
    for (const item of items) {
      if (!listed.has(item.id)) {
        listed.set(item.id, item);
      }
    }
    // A page of none new is the end as well, for a listing that answers every page whole.
    if (
      listed.size === before ||
      isLastPage({ page, given: items.length, asked: PAGE }, answer.resultInfo)
    ) {
      break;
    }
  }
  return [...listed.values()];
}

/**
 * Every version of a Worker, newest first — those a deployment can no longer choose among as well
 * as those it can (`listVersions`) — up to the newest thousand.
 */
export async function listAllVersions(
  scope: AccountScope,
  name: string,
): Promise<readonly WorkerVersion[]> {
  return newestFirst(scope, `${script(scope, name)}/versions`, 'items');
}

export async function getVersion(
  scope: AccountScope,
  name: string,
  versionId: string,
): Promise<WorkerVersion> {
  const answer = await scope.client.request<WorkerVersion>(
    'GET',
    `${script(scope, name)}/versions/${encodeURIComponent(versionId)}`,
  );
  return answer.result;
}

/** A version's share of a Worker's traffic. */
export interface VersionShare {
  readonly version_id: string;
  readonly percentage: number;
}

/** Which versions take a Worker's traffic, and how much each. */
export interface WorkerDeployment {
  readonly id: string;
  readonly created_on?: string;
  readonly versions: readonly VersionShare[];
  readonly annotations?: Readonly<Record<string, string>>;
}

/**
 * A Worker's deployments, the live one first, up to the newest thousand; nothing for a Worker that
 * does not exist.
 */
export async function listDeployments(
  scope: AccountScope,
  name: string,
): Promise<readonly WorkerDeployment[] | undefined> {
  return unlessMissing(newestFirst(scope, `${script(scope, name)}/deployments`, 'deployments'));
}

/**
 * The deployment a Worker's traffic goes by now, which is the first of its list, asked for alone;
 * nothing for a Worker with none, or one that does not exist.
 */
export async function liveDeployment(
  scope: AccountScope,
  name: string,
): Promise<WorkerDeployment | undefined> {
  const answer = await unlessMissing(
    scope.client.request<{ readonly deployments?: readonly WorkerDeployment[] }>(
      'GET',
      `${script(scope, name)}/deployments`,
      { query: { per_page: 1 } },
    ),
  );
  return answer?.result.deployments?.[0];
}

/**
 * Give a Worker's traffic to these versions, in these shares. The message is given whole: what a
 * deploy takes of one (`args.ts`) is well inside what Cloudflare keeps.
 */
export async function createDeployment(
  scope: AccountScope,
  name: string,
  versions: readonly VersionShare[],
  message: string,
): Promise<WorkerDeployment> {
  const answer = await scope.client.request<WorkerDeployment>(
    'POST',
    `${script(scope, name)}/deployments`,
    {
      body: {
        strategy: 'percentage',
        versions,
        annotations: { 'workers/message': message },
      },
      // The same shares asked for twice are the same deployment.
      repeatable: true,
    },
  );
  return answer.result;
}

export async function getScriptSubdomain(
  scope: AccountScope,
  name: string,
): Promise<ScriptSubdomain | undefined> {
  const answer = await unlessMissing(
    scope.client.request<ScriptSubdomain>('GET', `${script(scope, name)}/subdomain`),
  );
  return answer?.result;
}

export async function setScriptSubdomain(
  scope: AccountScope,
  name: string,
  subdomain: ScriptSubdomain,
): Promise<void> {
  await scope.client.request('POST', `${script(scope, name)}/subdomain`, {
    body: subdomain,
    repeatable: true,
  });
}

/** One of a Worker's Cron Triggers, as Cloudflare lists it. */
interface Schedule {
  readonly cron: string;
}

/** The Cron Triggers a Worker fires on, as written; none for a Worker that is not there. */
export async function getSchedules(scope: AccountScope, name: string): Promise<readonly string[]> {
  const answer = await unlessMissing(
    scope.client.request<{ readonly schedules?: readonly Schedule[] }>(
      'GET',
      `${script(scope, name)}/schedules`,
    ),
  );
  return (answer?.result.schedules ?? []).map((schedule) => schedule.cron);
}

/**
 * Replace a Worker's Cron Triggers with these. They are the Worker's, not a version's: the live
 * version is invoked on them as soon as Cloudflare has them everywhere, which it says may take as
 * long as fifteen minutes.
 */
export async function putSchedules(
  scope: AccountScope,
  name: string,
  crons: readonly string[],
): Promise<void> {
  await scope.client.request('PUT', `${script(scope, name)}/schedules`, {
    body: crons.map((cron) => ({ cron })),
    repeatable: true,
  });
}

/**
 * Set one secret of a Worker. Cloudflare makes this a new version, deployed at once — and refuses
 * it while the Worker's newest version is not the deployed one, which a Worker only uploaded with
 * `PUT` never is.
 */
export async function putSecret(
  scope: AccountScope,
  name: string,
  secret: { readonly name: string; readonly text: string },
  options: Pick<RequestOptions, 'revokes'> = {},
): Promise<void> {
  await scope.client.request('PUT', `${script(scope, name)}/secrets`, {
    ...options,
    body: { name: secret.name, text: secret.text, type: 'secret_text' },
    repeatable: true,
  });
}

/** The tag of the last Durable Object migration a Worker applied; nothing for one that applied none. */
export async function migrationTag(scope: AccountScope, name: string): Promise<string | undefined> {
  const answer = await unlessMissing(
    scope.client.request<{
      readonly default_environment?: { readonly script?: { readonly migration_tag?: string } };
    }>('GET', `${account(scope)}/workers/services/${encodeURIComponent(name)}`),
  );
  const tag = answer?.result.default_environment?.script?.migration_tag;
  return tag === undefined || tag === '' ? undefined : tag;
}

/** Delete a Worker; `force` deletes one still bound by others. Nothing to do for one that is gone. */
export async function deleteScript(
  scope: AccountScope,
  name: string,
  options: Pick<RequestOptions, 'revokes'> & { readonly force: boolean },
): Promise<void> {
  await unlessMissing(
    scope.client.request('DELETE', script(scope, name), {
      query: { force: options.force ? true : undefined },
      repeatable: true,
      revokes: options.revokes,
    }),
  );
}

/** A hostname attached to a Worker as its own domain. */
export interface CustomDomain {
  readonly hostname: string;
  readonly service: string;
}

/** The custom domains attached to a Worker, by hand or by any tool. */
export async function listCustomDomains(
  scope: AccountScope,
  service: string,
): Promise<readonly CustomDomain[]> {
  const answer = await scope.client.request<readonly CustomDomain[]>(
    'GET',
    `${account(scope)}/workers/domains`,
    { query: { service } },
  );
  return answer.result;
}
