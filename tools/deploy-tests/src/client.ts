import { setTimeout as sleepFor } from 'node:timers/promises';

import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import { httpDateMs } from '@stayingupwind/core/request';

import type { Config } from './config.ts';
import {
  asBoolean,
  asRecord,
  asString,
  asStrings,
  optionalRecord,
  optionalString,
} from './shapes.ts';

/**
 * The host's public API, as much of it as deploying a fixture takes: six calls, a bearer token, and
 * the retries the protocol asks for.
 *
 * Deliberately not a restatement of the API's contract. The platform publishes an OpenAPI document and
 * a typed client of its own; this reads the handful of fields it acts on and nothing else, so that a
 * field added, renamed or reordered upstream is not a thing this has to be taught.
 */

/** Sent by every call this tool makes, the readiness probe included. */
export const USER_AGENT = 'upwind-deploy-tests/1.0';

/**
 * How a refusal for going too fast is waited out.
 *
 * The API turns away a flood before it reaches anything expensive: a fixed number of requests per
 * minute, per token and per address. A deployment is the one thing a client does that is naturally a
 * burst — a bundle may name thousands of blobs, and each is a request — so a deployer that treated a
 * `429` as a failure would turn a large first deployment into a manual retry loop. It is not an error;
 * it is the API asking for a moment.
 *
 * No `retry-after` comes back, so the wait is this side's guess: it starts under the window, doubles,
 * and stops growing well inside it, because the counter is a rolling minute and a longer sleep buys
 * nothing.
 */
const RATE_LIMIT_ATTEMPTS = 8;
const RATE_LIMIT_FIRST_WAIT_MS = 2000;
const RATE_LIMIT_MAX_WAIT_MS = 30_000;

/**
 * How a call that never reached the API is made again.
 *
 * `fetch` reports everything below HTTP as a `TypeError` — a name that did not resolve, a connection
 * that timed out, a socket that closed part way through an answer. None of that is the API refusing
 * anything, and every one of these calls may be made twice without harm: a deployment is named by an
 * id this side minted, a blob is its own digest, and a finalize that arrives after the deployment
 * began answers with what began. So the call is simply made again — a few times, briefly, since a
 * network that is down stays down and somebody is waiting.
 */
const NETWORK_ATTEMPTS = 4;
const NETWORK_FIRST_WAIT_MS = 500;

/**
 * How long any one call may take.
 *
 * A connection the API accepts and then answers slowly — a trickle of headers, a body that never ends
 * — is not a failure `fetch` reports: it simply does not return. The loops above this are polling
 * against deadlines they only look at between calls, so a call with no bound of its own can hold a
 * fixture past every deadline there is. A timeout is treated as a network failure, because that is what
 * it is: the call did not arrive anywhere, and making it again is safe.
 *
 * Generous, because one of these calls carries a blob: a fixture's are small, and a minute of one is
 * already far past anything healthy.
 */
const REQUEST_TIMEOUT_MS = 60_000;

/**
 * How a failure of the platform's own is waited out.
 *
 * A `5xx` says nothing about what was asked, and every call here may be made twice without harm for
 * the same reasons a network retry is safe: a deployment is named by an id this side minted, a blob is
 * its own digest, a finalize after the fact answers with what began, and reading is reading. A run of
 * this suite is hours long and deploys hundreds of times; losing one fixture to one bad gateway is a
 * failure of this tool's making, not an observation about the adapter.
 *
 * Fewer attempts and a shorter first wait than a rate limit, which is a refusal with a window behind
 * it. This is either a moment or a real fault, and a real fault should be reported rather than sat on.
 */
const SERVER_ATTEMPTS = 4;
const SERVER_FIRST_WAIT_MS = 1000;
const SERVER_MAX_WAIT_MS = 8000;
const SERVER_ERROR = 500;

/**
 * How a host's "not now" is waited out.
 *
 * A host that cannot take a request for a while — one updating itself, say — answers `503` with
 * `retry-after`, and the same request is taken once the while is over. That is not the fault the
 * few quick attempts above are for: they are spent in seconds, and a host that asked for a minute
 * fails every fixture that deploys inside its window. So such an answer is waited out for as long
 * as the host asks, each wait bounded, a dozen times over — and never past the caller's own
 * deadline (`until`), which ends any wait sooner.
 */
const UNAVAILABLE_ATTEMPTS = 12;
const UNAVAILABLE_MAX_WAIT_MS = 120_000;
const SERVICE_UNAVAILABLE = 503;
const MS_PER_SECOND = 1000;
/** An API refusal is one bounded log line, even when the host returned a much larger message. */
const MAX_REFUSAL_MESSAGE = 2048;

export interface ApiErrorOptions extends ErrorOptions {
  readonly code: string;
  readonly status: number;
  /** How long the host asked to be left before the same request, where it said (`retry-after`). */
  readonly retryAfterMs?: number | undefined;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryAfterMs: number | undefined;

  constructor(message: string, options: ApiErrorOptions) {
    super(message, options);
    this.name = 'ApiError';
    this.code = options.code;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
  }
}

/** What a project's own answer says, of the parts a deployment is judged by. */
export interface ProjectDetail {
  readonly id: string;
  /** The hostname the host serves this project on; where the suite sends its requests. */
  readonly previewUrl: string;
  /** Which deployment the project answers with, and whether it answers at all. */
  readonly active: { readonly deploymentId: string | undefined; readonly mode: string } | undefined;
}

export interface EnvEntry {
  readonly name: string;
  /** `null` for a value the API will not read back; putting `null` back keeps what is stored. */
  readonly value: string | null;
  readonly secret: boolean;
}

export interface DeploymentDetail {
  readonly id: string;
  readonly projectId: string;
  readonly status: string;
  readonly errorMessage: string | undefined;
  /** The step it is on, or nothing between steps: progress, for the wait to be judged by. */
  readonly currentStep: string | undefined;
  /**
   * Where the host serves this deployment and no other, where it gives a deployment a URL of its own;
   * nothing where it gives none, or has not yet.
   */
  readonly url: string | undefined;
}

export interface Client {
  getProject(): Promise<ProjectDetail>;
  getEnv(): Promise<EnvEntry[]>;
  putEnv(env: readonly EnvEntry[]): Promise<void>;
  /** Registers the bundle; answers the digests the host does not already hold. */
  createDeployment(bundle: DeploymentBundle): Promise<string[]>;
  putBlob(deploymentId: string, sha256: string, bytes: Uint8Array): Promise<void>;
  finalize(deploymentId: string): Promise<string>;
  /** `signal` ends this read — and any wait it is in — sooner than the client's own deadline. */
  getDeployment(deploymentId: string, signal?: AbortSignal): Promise<DeploymentDetail>;
}

function isRateLimited(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'rate_limited';
}

/**
 * `fetch` wraps what actually went wrong as the `cause` of a `TypeError`. A `TypeError` without one is
 * this file's own bug, and repeating a bug four times is not a retry.
 */
function isNetworkFailure(error: unknown): boolean {
  // `AbortSignal.timeout` rejects with a `TimeoutError`, which is this side's own bound rather than
  // anything the API said, so it is made again like any other call that did not arrive. It arrives as a
  // `DOMException` and not as the `TypeError` everything else below HTTP comes as — measured on Node 24
  // against a server that accepts a connection and never answers, which is the case this is for.
  return (
    (error instanceof TypeError && error.cause !== undefined) ||
    (error instanceof DOMException && error.name === 'TimeoutError')
  );
}

/** A host asking to be called again later (`UNAVAILABLE_ATTEMPTS`), rather than failing. */
function isUnavailableFor(error: unknown): error is ApiError & { readonly retryAfterMs: number } {
  return (
    error instanceof ApiError &&
    error.status === SERVICE_UNAVAILABLE &&
    error.retryAfterMs !== undefined
  );
}

function isServerFailure(error: unknown): boolean {
  return error instanceof ApiError && error.status >= SERVER_ERROR && !isUnavailableFor(error);
}

/**
 * `retry-after` in milliseconds, as either form HTTP gives it — delay-seconds or an HTTP-date — or
 * nothing for a header that is absent or says neither.
 */
export function retryAfterOf(header: string | null, now = Date.now()): number | undefined {
  const value = header?.trim() ?? '';
  if (/^\d+$/u.test(value)) return Number(value) * MS_PER_SECOND;
  const at = httpDateMs(value);
  return at === undefined ? undefined : Math.max(0, at - now);
}

/** How long a host's "not now" is waited for: as long as it asked, and never past the bound. */
export function unavailableWait(error: unknown): number | undefined {
  return isUnavailableFor(error)
    ? Math.min(error.retryAfterMs, UNAVAILABLE_MAX_WAIT_MS)
    : undefined;
}

interface Retries {
  readonly attempts: number;
  readonly first: number;
  readonly max: number;
  readonly retry: (error: unknown) => boolean;
  /** The wait a failure itself asks for, in place of the doubling one; never more than `max`. */
  readonly waitOf?: (error: unknown) => number | undefined;
  /** Where the caller stops waiting: nothing is tried again, nor waited for, past it. */
  readonly until: AbortSignal | undefined;
}

async function retrying<T>(call: () => Promise<T>, options: Retries): Promise<T> {
  let wait = options.first;
  for (let attempt = 1; attempt < options.attempts; attempt += 1) {
    try {
      return await call();
    } catch (error) {
      if (options.until?.aborted === true || !options.retry(error)) {
        throw error;
      }
      const asked = options.waitOf?.(error);
      await sleepFor(Math.min(asked ?? wait, options.max), undefined, { signal: options.until });
      wait = Math.min(wait * 2, options.max);
    }
  }
  // The last attempt is outside the loop so that what reaches the caller is the failure itself, rather
  // than a sentence of this file's invention about how many tries it had.
  return call();
}

/** Remove credentials before normalizing or shortening any text that the API may have echoed. */
function diagnosticText(value: string, privateValues: ReadonlySet<string>): string {
  let redacted = value;
  const secrets = [...privateValues].toSorted((left, right) => right.length - left.length);
  for (const secret of secrets) {
    if (secret.length > 0) redacted = redacted.replaceAll(secret, '[redacted]');
  }
  return redacted.replaceAll(/[\p{Cc}\p{Cf}\p{Z}]+/gu, ' ').trim();
}

/** Keep the host's reason beside its status and code, without printing arbitrary response bodies. */
function refusalOf(
  status: number,
  body: string,
  privateValues: ReadonlySet<string>,
  retryAfterMs?: number,
): ApiError {
  let code = 'unknown';
  let detail = '';
  try {
    const error = optionalRecord(asRecord(JSON.parse(body))['error']);
    if (typeof error?.['code'] === 'string') code = error['code'];
    if (typeof error?.['message'] === 'string') detail = error['message'];
  } catch {
    // A body that is not the API's shape says nothing beyond the status, which is enough to act on.
  }
  const reason = diagnosticText(detail, privateValues);
  const prefix = `HTTP ${String(status)} (${diagnosticText(code, privateValues)})`;
  const message = reason === '' ? prefix : `${prefix}: ${reason}`;
  return new ApiError(
    message.length > MAX_REFUSAL_MESSAGE
      ? `${message.slice(0, MAX_REFUSAL_MESSAGE - 1)}…`
      : message,
    { code, status, retryAfterMs },
  );
}

/** What a call sends beside its method and path, and where its caller stops waiting for it. */
interface Sent {
  readonly body?: BodyInit;
  readonly contentType?: string;
  readonly signal?: AbortSignal | undefined;
}

/** The signal that ends with whichever of the two ends first; either may be absent. */
function eitherEnds(
  first: AbortSignal | undefined,
  second: AbortSignal | undefined,
): AbortSignal | undefined {
  if (first === undefined) return second;
  if (second === undefined) return first;
  return AbortSignal.any([first, second]);
}

/**
 * The API, as this tool asks it. `until` is where its caller stops waiting — the suite's hook
 * (`hook.ts`) — and a request under way then, or a retry not yet made, ends there: an answer that
 * came after it would come to a hook the harness has already cut off.
 */
export function createClient(config: Config, until?: AbortSignal): Client {
  const privateValues = new Set([config.token]);

  function rememberSecrets(entries: readonly EnvEntry[]): void {
    for (const entry of entries) {
      if (entry.secret && entry.value !== null && entry.value !== '')
        privateValues.add(entry.value);
    }
  }

  async function once(
    method: string,
    path: string,
    sent: Sent,
    ends: AbortSignal | undefined,
  ): Promise<unknown> {
    const { body, contentType } = sent;
    const response = await fetch(new URL(path, config.baseUrl), {
      method,
      headers: {
        authorization: `Bearer ${config.token}`,
        'user-agent': USER_AGENT,
        ...(contentType !== undefined && { 'content-type': contentType }),
      },
      ...(body !== undefined && { body }),
      signal:
        ends === undefined
          ? AbortSignal.timeout(REQUEST_TIMEOUT_MS)
          : AbortSignal.any([AbortSignal.timeout(REQUEST_TIMEOUT_MS), ends]),
    });
    const text = await response.text();
    if (!response.ok) {
      const retryAfterMs = retryAfterOf(response.headers.get('retry-after'));
      throw refusalOf(response.status, text, privateValues, retryAfterMs);
    }
    return text === '' ? {} : (JSON.parse(text) as unknown);
  }

  function request(method: string, path: string, sent: Sent = {}): Promise<unknown> {
    // Where this call stops: the client's deadline, or the caller's own for this call, whichever
    // comes first — a read its caller has stopped waiting for is not waited out behind its back.
    const ends = eitherEnds(until, sent.signal);
    // The host's "not now" is waited out a dozen times for the whole call, however the rate limit
    // around it starts it again.
    let waitsLeft = UNAVAILABLE_ATTEMPTS - 1;
    function waitedFor(error: unknown): boolean {
      if (!isUnavailableFor(error) || waitsLeft <= 0) return false;
      waitsLeft -= 1;
      return true;
    }
    function arrived(): Promise<unknown> {
      return retrying(() => once(method, path, sent, ends), {
        attempts: NETWORK_ATTEMPTS,
        first: NETWORK_FIRST_WAIT_MS,
        max: NETWORK_FIRST_WAIT_MS * 2 ** NETWORK_ATTEMPTS,
        retry: isNetworkFailure,
        until: ends,
      });
    }
    function answered(): Promise<unknown> {
      return retrying(arrived, {
        attempts: SERVER_ATTEMPTS,
        first: SERVER_FIRST_WAIT_MS,
        max: SERVER_MAX_WAIT_MS,
        retry: isServerFailure,
        until: ends,
      });
    }
    function available(): Promise<unknown> {
      return retrying(answered, {
        attempts: UNAVAILABLE_ATTEMPTS,
        first: UNAVAILABLE_MAX_WAIT_MS,
        max: UNAVAILABLE_MAX_WAIT_MS,
        retry: waitedFor,
        waitOf: unavailableWait,
        until: ends,
      });
    }
    // Innermost first: a call that never arrived has not used the API's patience at all, a `5xx` has
    // used none of its window either, a host's "not now" waits as long as it asked, and a rate limit
    // is the one whose window counts every call — so it is the budget the others spend inside.
    return retrying(available, {
      attempts: RATE_LIMIT_ATTEMPTS,
      first: RATE_LIMIT_FIRST_WAIT_MS,
      max: RATE_LIMIT_MAX_WAIT_MS,
      retry: isRateLimited,
      until: ends,
    });
  }

  const project = `/v1/projects/${config.projectId}`;
  return {
    async getProject(): Promise<ProjectDetail> {
      const answer = asRecord(await request('GET', project));
      const detail = asRecord(answer['project']);
      const active = optionalRecord(answer['active']);
      return {
        id: asString(detail['id']),
        previewUrl: asString(detail['previewUrl']),
        active:
          active === undefined
            ? undefined
            : {
                deploymentId: optionalString(optionalRecord(active['app'])?.['deploymentId']),
                mode: optionalString(active['mode']) ?? 'unknown',
              },
      };
    },
    async getEnv(): Promise<EnvEntry[]> {
      const answer = asRecord(await request('GET', `${project}/env`));
      const entries = answer['env'];
      if (!Array.isArray(entries)) {
        throw new TypeError('the API answered no environment');
      }
      const environment = entries.map((entry) => {
        const record = asRecord(entry);
        return {
          name: asString(record['name']),
          value: optionalString(record['value']) ?? null,
          // Asked for rather than coerced: `preflight` puts back what it reads, and a flag read as
          // `false` because it was malformed would be a flag put back as `false` — a secret turned into
          // a plain value by the one operation that promises to change nothing.
          secret: asBoolean(record['secret']),
        };
      });
      rememberSecrets(environment);
      return environment;
    },
    async putEnv(env: readonly EnvEntry[]): Promise<void> {
      rememberSecrets(env);
      await request('PUT', `${project}/env`, {
        body: JSON.stringify({ env }),
        contentType: 'application/json',
      });
    },
    async createDeployment(bundle: DeploymentBundle): Promise<string[]> {
      const answer = asRecord(
        await request('POST', `${project}/deployments`, {
          body: JSON.stringify(bundle),
          contentType: 'application/json',
        }),
      );
      return asStrings(answer['missing']);
    },
    async putBlob(deploymentId: string, sha256: string, bytes: Uint8Array): Promise<void> {
      // The content type a blob is served under comes from the bundle, which the host already holds;
      // what travels here is the bytes.
      await request('PUT', `${project}/deployments/${deploymentId}/blobs/${sha256}`, {
        body: bytes as BodyInit,
        contentType: 'application/octet-stream',
      });
    },
    async finalize(deploymentId: string): Promise<string> {
      const answer = asRecord(
        await request('POST', `${project}/deployments/${deploymentId}/finalize`),
      );
      return asString(asRecord(answer['run'])['id']);
    },
    async getDeployment(deploymentId: string, signal?: AbortSignal): Promise<DeploymentDetail> {
      const path = `${project}/deployments/${deploymentId}`;
      const answer = asRecord(await request('GET', path, { signal }));
      const detail = asRecord(answer['deployment']);
      const run = optionalRecord(answer['run']);
      return {
        id: asString(detail['id']),
        projectId: asString(detail['projectId']),
        status: asString(detail['status']),
        errorMessage: optionalString(optionalRecord(detail['error'])?.['message']),
        currentStep: optionalString(run?.['currentStep']),
        url: optionalString(detail['url']),
      };
    },
  };
}
