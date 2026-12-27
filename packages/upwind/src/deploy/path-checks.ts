import { EDGE_DEBUG_HEADER } from '@stayingupwind/core/request';

import { onSite } from './workers/protocol.ts';

/**
 * The paths a deployment is asked before it is made the live one (`deploy.checks`), and how each
 * answer is judged — one judgement for `upwind preview`, `upwind deploy` and `upwind rollback`, so
 * that a path a preview passes is one a deploy passes.
 *
 * A path fails where nothing answers it, where the edge says it had no deployment to serve it, or
 * where it is answered with a server error. A path written as `{ path, expect }` fails as well where
 * its status is not one of those it expects — a redirect it means to send, a 401 a signed-out
 * visitor is meant to get, a 200 a page is meant to answer with rather than a 404. The first three
 * hold whatever a check expects: `expect` names statuses below 500 alone (the adapter's schema), and
 * an answer with no deployment behind it fails even where its status is one expected.
 *
 * Each is asked once, without following a redirect, with nothing of the person running it — no
 * cookie, no credential — and only of the site the deployment is reached at.
 */

/** A check as the project's configuration writes it: a path, or a path and the statuses it expects. */
export type DeployCheck =
  | string
  | { readonly path: string; readonly expect?: readonly number[] | undefined };

/** How one path was answered, and how that was judged. */
export interface CheckResult {
  readonly path: string;
  /** The statuses `deploy.checks` expects of it; none where it expects any below 500. */
  readonly expect: readonly number[] | undefined;
  /** The status it was answered with; none where it was not answered. */
  readonly status: number | undefined;
  readonly ok: boolean;
  /** Why it failed, as a sentence that names the path; none where it passed. */
  readonly reason: string | undefined;
}

const REQUEST_TIMEOUT_MS = 15_000;
const SERVER_ERROR = 500;
/** What the edge says of a request it had no deployment to serve (`handleStandalone`). */
const NO_DEPLOYMENT = new Set(['reason=no-pointer', 'reason=pointer-unavailable']);

export function pathOf(check: DeployCheck): string {
  return typeof check === 'string' ? check : check.path;
}

export function expectOf(check: DeployCheck): readonly number[] | undefined {
  return typeof check === 'string' ? undefined : check.expect;
}

/** The statuses, as a sentence lists them: `200`, `301 or 308`, `200, 304 or 404`. */
function statusList(statuses: readonly number[]): string {
  const said = statuses.map(String);
  const last = said.pop();
  return said.length === 0 ? (last ?? '') : `${said.join(', ')} or ${last ?? ''}`;
}

/** What a check expects, in words: `200`, or any status below 500. */
export function expectation(check: Pick<CheckResult, 'expect'>): string {
  return check.expect === undefined ? 'below 500' : statusList(check.expect);
}

/** How a path is asked: where, with which headers, through what, and until when. */
export interface AskOptions {
  readonly origin: URL;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly fetch?: typeof fetch | undefined;
  /** Stops the asking: a path asked when it aborts is neither passed nor failed. */
  readonly signal?: AbortSignal | undefined;
}

function result(
  check: DeployCheck,
  status: number | undefined,
  reason: string | undefined,
): CheckResult {
  return { path: pathOf(check), expect: expectOf(check), status, ok: reason === undefined, reason };
}

/** Why an answer fails the check; nothing where it passes. */
function judged(check: DeployCheck, response: Response): string | undefined {
  const path = pathOf(check);
  const said = (response.headers.get(EDGE_DEBUG_HEADER) ?? '').split(';');
  if (said.some((part) => NO_DEPLOYMENT.has(part.trim()))) {
    return `${path} was answered with no deployment`;
  }
  const { status } = response;
  if (status >= SERVER_ERROR) {
    return `${path} was answered with ${String(status)}`;
  }
  const expected = expectOf(check);
  if (expected !== undefined && !expected.includes(status)) {
    return `${path} was answered with ${String(status)}, and deploy.checks expects ${statusList(expected)}`;
  }
  return undefined;
}

/**
 * Ask one path and judge its answer; nothing where the asking was stopped before it was answered,
 * which neither passes nor fails it.
 */
export async function askPath(
  check: DeployCheck,
  options: AskOptions,
): Promise<CheckResult | undefined> {
  const send = options.fetch ?? fetch;
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const { signal: stop } = options;
  try {
    const response = await send(onSite(options.origin.origin, pathOf(check)), {
      headers: options.headers ?? {},
      redirect: 'manual',
      signal: stop === undefined ? timeout : AbortSignal.any([timeout, stop]),
    });
    await response.body?.cancel();
    return result(check, response.status, judged(check, response));
  } catch (error) {
    if (stop?.aborted === true) {
      return undefined;
    }
    const detail = error instanceof Error ? error.message : String(error);
    return result(check, undefined, `${pathOf(check)} was not answered: ${detail}`);
  }
}

/** Ask every path in turn, as given; those the asking was stopped before are left out. */
export async function askPaths(
  checks: readonly DeployCheck[],
  options: AskOptions,
): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  for (const check of checks) {
    if (options.signal?.aborted === true) {
      break;
    }
    const asked = await askPath(check, options);
    if (asked !== undefined) {
      results.push(asked);
    }
  }
  return results;
}

/** One line for a result: `/checkout 404, expected 200 — failed`. */
export function describeResult(checked: CheckResult): string {
  const answered = checked.status === undefined ? 'no answer' : String(checked.status);
  return `${checked.path} ${answered}, expected ${expectation(checked)} — ${checked.ok ? 'passed' : 'failed'}`;
}
