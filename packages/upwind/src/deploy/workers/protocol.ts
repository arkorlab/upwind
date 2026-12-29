/**
 * How a deploy speaks to the two Workers of its own it puts on an account — the deploy agent
 * (`./agent.ts`) and the edge's entry (`./edge.ts`) — read by the command under Node and by the
 * Workers alike, and so holding nothing either side's runtime lacks.
 */

/** Where the agent answers, each behind its key. */
export const AGENT_PATHS = {
  /** Whether the agent holds the key it was asked with. */
  health: '/v1/health',
  /** A value of the edge's namespace, read or written (`EDGE_STATE`). */
  kv: '/v1/kv/',
  /** An object of the bucket, read or written (`ARTIFACTS`). */
  blob: '/v1/blob/',
  /** Which of a list of the bucket's keys it does not hold. */
  missing: '/v1/blobs/missing',
  seedScope: '/v1/cache/seed-scope',
  seedEntries: '/v1/cache/seed-entries',
  retireScope: '/v1/cache/retire-scope',
  /** What the World of the project's workflows is told of a deployment, where the project has one. */
  registerDeployment: '/v1/workflows/register',
  makeDeploymentLive: '/v1/workflows/make-live',
  retireDeployment: '/v1/workflows/retire',
  /** A batch of the bucket's objects deleted, for a project being destroyed and for nothing else. */
  purge: '/v1/purge',
} as const;

/**
 * A write's metadata, as JSON percent-encoded (`encodeURIComponent`): a header value holds Latin-1
 * alone, and a pathname a build records there need not be.
 */
export const METADATA_HEADER = 'x-upwind-metadata';

/**
 * On every answer of the agent's own. One without it is Cloudflare's, given in the agent's place:
 * most often where the agent just uploaded is not there yet, by a 404 or a 500.
 */
export const AGENT_HEADER = 'x-upwind-agent';

/** On every request a call to the agent is made of, the same: which of them are one call. */
export const AGENT_CALL_HEADER = 'x-upwind-call';

/** The shortest key the agent will hold: shorter, and it answers nothing. */
export const AGENT_KEY_MIN_LENGTH = 32;

/** How many keys one question about missing objects may name. */
export const MISSING_BATCH = 1000;

/**
 * The object in the artifacts bucket that says whose the bucket is (`account.ts`): the one a purge
 * leaves, so that a destroy stopped half way can be run again on what it marked as the project's.
 */
export const OWNER_KEY = 'upwind/owner.json';

/** What the agent's mode is when it may destroy, and is otherwise never. */
export const DESTROY_MODE = 'destroy';

/**
 * The agent's bindings of the deployments a run works on, by id, comma-separated: those it may
 * stage, seeding their scope of the runtime cache and keeping their bundle, and those it may delete,
 * whose scope it retires first. One that names none is not bound.
 */
export const AGENT_SEEDS = 'AGENT_SEEDS';
export const AGENT_RETIRES = 'AGENT_RETIRES';
/**
 * The one the edge serves already, where a run only confirms it: the World of the project's
 * workflows may be told so again, and nothing of the deployment is staged.
 */
export const AGENT_LIVE = 'AGENT_LIVE';

/** How many ids one of them holds: 25 bytes and a comma each, and a Worker's variable holds 5 KiB. */
export const IDS_PER_BINDING = 190;

/** The binding of a part of what one variable may not hold, counted from 0: `NAME`, `NAME_2`… */
export function partBindingName(name: string, part: number): string {
  return part === 0 ? name : `${name}_${part + 1}`;
}

/** Every part of it a version holds, until one is not; `bound` reads one of its bindings. */
export function boundParts(bound: (name: string) => unknown, name: string): string[] {
  const parts: string[] = [];
  let part = bound(partBindingName(name, 0));
  while (typeof part === 'string') {
    parts.push(part);
    part = bound(partBindingName(name, parts.length));
  }
  return parts;
}

/**
 * Where the edge says which deployment it serves: under `/__upwind`, a prefix an application never
 * holds a route of, and answered before the deployment is.
 */
export const READINESS_PATH = '/__upwind/deployment';

/** What the edge says there. */
export interface Readiness {
  /** The deployment its pointer names; nothing for an edge with no pointer. */
  readonly deploymentId: string | undefined;
  readonly manifestId: string | undefined;
  /** The version of the edge that answered, as Cloudflare numbers it. */
  readonly versionId: string | undefined;
  /** Whether the manifest is where the edge reads it from: the namespace, and the bucket behind it. */
  readonly manifest: { readonly kv: boolean; readonly r2: boolean };
}

/**
 * The edge's bindings of its deployment's cron jobs: `CRONS`, then `CRONS_2`, `CRONS_3`…, each a
 * part of the jobs by the trigger each fires on (`CronTable`), as JSON small enough for one variable.
 */
export const CRONS_BINDING = 'CRONS';

/** How many bytes of the jobs one binding holds at most: a Worker's variable holds 5 KiB. */
export const CRONS_PART_BYTES = 5000;

/**
 * The secret a cron job is sent with as a bearer token, where the project set one: the name Vercel
 * reads it by, which an application's route compares the header with.
 */
export const CRON_SECRET = 'CRON_SECRET';

/**
 * The URL of a path on a site: the path written after the site's origin, not resolved against it, so
 * that none names another host. Resolved, one that begins `//` or `/\` is a URL of the host it goes on
 * to name.
 */
export function onSite(origin: string, path: string): URL {
  if (!path.startsWith('/')) {
    throw new Error(`"${path}" is not a path: it does not begin with "/"`);
  }
  return new URL(`${origin}${path}`);
}

/** What a cron job's request says it is. */
export const CRON_USER_AGENT = 'upwind-cron/1.0';

/** The schedule a cron job fired on, as the project wrote it, under the name Vercel sends it by. */
export const CRON_SCHEDULE_HEADER = 'x-vercel-cron-schedule';

/** One cron job: the path it is a GET of, and the schedule it was declared on. */
export interface CronRun {
  readonly path: string;
  readonly schedule: string;
}

/** A deployment's cron jobs, by the Cloudflare Cron Trigger each fires on. */
export type CronTable = Readonly<Record<string, readonly CronRun[]>>;
