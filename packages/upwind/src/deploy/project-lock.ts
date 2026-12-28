import { setTimeout as waitFor } from 'node:timers/promises';

import {
  CloudflareApiError,
  type CloudflareClient,
  type CloudflareClientOptions,
  type RequestOptions,
} from './cloudflare/client.ts';
import type { AccountScope } from './cloudflare/workers.ts';
import { deployFetch, UndeliveredError } from './deploy-fetch.ts';
import type { ProjectNames } from './names.ts';
import { AGENT_CALL_HEADER, AGENT_PATHS } from './workers/protocol.ts';

const CLIENT_ERROR = 400;
const CONFLICT = 409;
const SERVER_ERROR = 500;
const BUCKET_EXISTS = 10_073;
const SECOND_MS = 1000;
const MILLISECOND_DIGITS = 3;
const NAME_HOLD_MS = 60_000;

/**
 * Only a project's account-changing commands use this bucket. It is never bound to a Worker, and
 * never holds objects. R2's REST create refuses an existing name: a successful create owns the
 * exclusion until its one delete. Neither request may be repeated after an uncertain
 * outcome. A second delete could remove a later run's bucket.
 *
 * A write with an unknown outcome also keeps the lock: a rejected promise does not prove the
 * server stopped writing. The guarded account client and agent fetch record these even where a
 * caller catches the failure (such as agent cleanup), and refuse subsequent writes and retries. One
 * the server cannot have had all of was not made (`UndeliveredError`), and keeps nothing.
 *
 * One write is made after it all the same: the one that takes the agent's key away as a run ends
 * (`revokes`). Nothing that may still be running depends on the key, and refused, the key of a run
 * that failed would be the one left working. It too is made once: not again after an outcome of its
 * own that is unknown.
 *
 * What a deploy stages, the files it sends through the agent and the Functions it uploads, leaves
 * the same made twice as once (`staged`), and so does what it tells the World of the project's
 * workflows of a deployment. So it is made again where its answer was lost, as a connection that
 * breaks off loses it, or was a server error: a first deploy meets a 500 from Cloudflare, where the
 * agent just uploaded is not there yet, and from the agent, where what it is bound to is not. The
 * attempt that is taken finds, or leaves, what the others may have written, and so settles them; a
 * write of which none is taken keeps the lock. What takes something away, a purge or a scope's
 * retirement, is as uncertain after one failure as any other write.
 *
 * There is no timeout or takeover. A lost create answer or a stopped process leaves the bucket for
 * an operator to remove, after every command using it has stopped. A read of its presence cannot
 * establish ownership, so an unsuccessful create never releases it.
 */

/** Double hyphens keep this apart from every derived project and application store name. */
export function projectLockBucket(names: ProjectNames): string {
  return `upwind--${names.project}--deploy-lock`;
}

function recovery(bucket: string): string {
  return `after confirming every deploy, rollback and destroy of this project has stopped and any uncertain provider-side mutation has settled, delete the empty R2 bucket ${bucket} by hand before running one again; never delete it while a command may still be running`;
}

/** A write may still be running on the provider, and must not be blindly retried. */
export class ProjectWriteUncertainError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ProjectWriteUncertainError';
  }
}

export interface LockedProject {
  readonly scope: AccountScope;
  /** The agent's requests, observed even when its caller catches a failed write. */
  readonly fetch: typeof fetch;
}

/** The writes whose outcome nothing says. */
interface Unsettled {
  /** Those that may still be running: no write is made after one. */
  readonly uncertain: Set<string>;
  /** Those that failed and are made again, by the call each is an attempt of, until one is taken. */
  readonly failed: Map<string, string>;
}

function writes(method: string): boolean {
  const normalized = method.toUpperCase();
  return normalized !== 'GET' && normalized !== 'HEAD' && normalized !== 'OPTIONS';
}

/**
 * What is posted to the agent, and made twice leaves what once does: a build's staging to the cache,
 * the rest of which is put, each name taking one set of bytes; and whether runs may start on a
 * deployment, and which one is live, as the World of the project's workflows is told.
 */
const POSTED_AGAIN: ReadonlySet<string> = new Set([
  AGENT_PATHS.makeDeploymentLive,
  AGENT_PATHS.registerDeployment,
  AGENT_PATHS.retireDeployment,
  AGENT_PATHS.seedEntries,
  AGENT_PATHS.seedScope,
]);

/** Whether an agent write made twice leaves what once does. */
function staged(method: string, pathname: string): boolean {
  return method === 'PUT' || POSTED_AGAIN.has(pathname);
}

function unknownOutcome(error: unknown): boolean {
  if (error instanceof UndeliveredError) {
    return false;
  }
  return (
    !(error instanceof CloudflareApiError) ||
    error.unsettled ||
    error.status === 0 ||
    error.status >= SERVER_ERROR ||
    error.status < CLIENT_ERROR
  );
}

function writeOptions(
  method: string,
  options: RequestOptions | undefined,
): RequestOptions | undefined {
  return writes(method) && options?.staged !== true ? { ...options, repeatable: false } : options;
}

/**
 * Watch every write under the exclusion, including errors a caller handles itself. A negative
 * follow-up read cannot establish that an earlier timed-out mutation will never commit.
 */
function guardedProject(
  scope: AccountScope,
  send: typeof fetch,
  { uncertain, failed }: Unsettled,
): LockedProject {
  const refuseAfterUncertainty = (): void => {
    if (uncertain.size > 0) {
      throw new ProjectWriteUncertainError(
        'an earlier project write has an unknown outcome; no further writes are made',
      );
    }
  };
  const guard = async <T>(
    method: string,
    path: string,
    options: RequestOptions | undefined,
    call: (options: RequestOptions | undefined) => Promise<T>,
  ): Promise<T> => {
    const write = writes(method);
    const operation = `${method} ${path}`;
    const revokes = options?.revokes === true && !uncertain.has(operation);
    if (write && !revokes) {
      refuseAfterUncertainty();
    }
    try {
      return await call(writeOptions(method, options));
    } catch (error) {
      if (write && unknownOutcome(error)) {
        uncertain.add(operation);
      }
      throw error;
    }
  };
  const client: CloudflareClient = {
    request: <T>(method: string, path: string, options?: RequestOptions) =>
      guard(method, path, options, (once) => scope.client.request<T>(method, path, once)),
    raw: (method, path, options) =>
      guard(method, path, options, (once) => scope.client.raw(method, path, once)),
  };
  const observed: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    // This POST asks only which blobs are missing. Every other non-read agent route mutates.
    const write =
      writes(request.method) &&
      !(request.method === 'POST' && url.pathname === AGENT_PATHS.missing);
    if (!write) {
      return send(request);
    }
    refuseAfterUncertainty();
    const operation = `${request.method} ${url.host}${url.pathname}`;
    const call = request.headers.get(AGENT_CALL_HEADER) ?? operation;
    const again = staged(request.method, url.pathname);
    let response: Response;
    try {
      response = await send(request);
    } catch (error) {
      if (error instanceof UndeliveredError) {
        throw error;
      }
      if (again) {
        failed.set(call, operation);
        throw error;
      }
      uncertain.add(operation);
      throw new ProjectWriteUncertainError(`${operation} has an unknown outcome`, { cause: error });
    }
    if (response.ok) {
      failed.delete(call);
    }
    if (response.status >= SERVER_ERROR) {
      if (again) {
        failed.set(call, operation);
        return response;
      }
      uncertain.add(operation);
      try {
        await response.body?.cancel();
      } catch {
        // Failure to discard the answer does not make the already uncertain write safe to retry.
      }
      throw new ProjectWriteUncertainError(
        `${operation} answered ${response.status} with an unknown outcome`,
      );
    }
    return response;
  };
  return { scope: { ...scope, client }, fetch: observed };
}

type LockIo = Pick<CloudflareClientOptions, 'fetch' | 'now' | 'sleep'>;

function timestamp(value = ''): number {
  // Date.parse alone also accepts a bare number and rolls an impossible day into the next month.
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return NaN;
  const normalized = value.replace(
    /(?:\.(\d{1,3}))?Z$/u,
    (_, fraction: string | undefined = '') => `.${fraction.padEnd(MILLISECOND_DIGITS, '0')}Z`,
  );
  return normalized === new Date(ms).toISOString() ? ms : NaN;
}

/**
 * R2 also uses 10073 for a bucket another command still owns. Only an explicit refusal to reuse
 * a deleted name proves this create did nothing and tells us when to ask again (#906).
 */
function nameHold(
  error: unknown,
  now: () => number,
): { deleted: number; until: number; current: number } | undefined {
  if (
    !(error instanceof CloudflareApiError) ||
    error.unsettled ||
    error.status !== CONFLICT ||
    error.codes[0] !== BUCKET_EXISTS ||
    error.refusal === undefined
  ) {
    return undefined;
  }
  const match = /^Bucket was deleted at (\S+); same-name recreation is blocked until (\S+)$/u.exec(
    error.refusal.message,
  );
  if (match === null) return undefined;

  const deleted = timestamp(match[1]);
  const until = timestamp(match[2]);
  // HTTP Date is on R2's clock but rounded down to seconds. The refusal cannot predate deletion.
  const server = Date.parse(error.refusal.date ?? '');
  const current = Number.isFinite(server) ? server : now();
  return { deleted, until, current };
}

function retryDelay(error: unknown, bucket: string, now: () => number, attempt: number): number {
  if (error instanceof UndeliveredError) throw error;

  const why = error instanceof Error ? error.message : String(error);
  const failed = `could not acquire the project lock ${bucket}: ${why}`;
  const hold = nameHold(error, now);
  if (hold === undefined) {
    throw new Error(
      `${failed}. If another command holds the lock, wait for it to finish and retry. If the lock remains, ${recovery(bucket)}`,
      { cause: error },
    );
  }

  const { deleted, until, current } = hold;
  const duration = until - deleted;
  if (attempt === 0 && duration > 0 && duration <= NAME_HOLD_MS && current >= deleted - SECOND_MS) {
    return Math.max(0, until - Math.max(deleted, current));
  }
  // Even an unusable deadline is no reason to tell someone to delete a bucket.
  throw new Error(`${failed}. Try again after the time R2 reports.`, { cause: error });
}

async function acquire(
  scope: AccountScope,
  path: string,
  bucket: string,
  io: LockIo,
): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      // https://github.com/cloudflare/workers-sdk/blob/55b3d470da1a8ab32ae9317043dbfbfe73cef00e/packages/wrangler/src/r2/helpers/bucket.ts#L185-L190
      await scope.client.request('POST', path, { body: { name: bucket }, repeatable: false });
      return;
    } catch (error) {
      const wait = retryDelay(error, bucket, io.now ?? Date.now, attempt);
      console.warn(
        `upwind: R2 reserved the name ${bucket} after deletion. Retrying in ${Math.ceil(wait / SECOND_MS)}s.`,
      );
      if (wait > 0) await (io.sleep ?? waitFor)(wait);
    }
  }
}

/** Run with account-wide exclusion for this project, before reading its account or stores. */
export async function withProjectLock<T>(
  scope: AccountScope,
  names: ProjectNames,
  run: (held: LockedProject) => Promise<T>,
  io: LockIo = {},
): Promise<T> {
  const bucket = projectLockBucket(names);
  const path = `/accounts/${encodeURIComponent(scope.accountId)}/r2/buckets`;
  await acquire(scope, path, bucket, io);
  const unsettled: Unsettled = { uncertain: new Set(), failed: new Map() };
  const held = guardedProject(scope, io.fetch ?? deployFetch, unsettled);
  try {
    return await run(held);
  } finally {
    const writesLeft = [...unsettled.uncertain, ...unsettled.failed.values()];
    if (writesLeft.length > 0) {
      console.warn(
        `upwind: retained the project lock ${bucket}: a mutating request may still be running (${writesLeft.join('; ')}). Confirm its provider-side outcome has settled before manual recovery; a negative read is not proof that it finished; ${recovery(bucket)}`,
      );
    } else {
      try {
        await scope.client.request('DELETE', `${path}/${encodeURIComponent(bucket)}`, {
          repeatable: false,
        });
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        console.warn(
          `upwind: could not release the project lock ${bucket}: ${why}; ${recovery(bucket)}`,
        );
      }
    }
  }
}
