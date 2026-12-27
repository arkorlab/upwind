import { setTimeout as after } from 'node:timers/promises';

import {
  type Entrypoint,
  functionOfEntrypoint,
  isTemplate,
  onDemandEntrypoints,
  requestedPathname,
} from '@stayingupwind/core/bundle';
import { isReserved, requestPathOf, validationPathnameFor } from '@stayingupwind/core/manifest';

import { answerTo, failureStatus, forwarded } from './answers.ts';
import { DEFAULT_PROVER_AGENT } from './browser-samples.ts';
import { proverNavigation } from './browsers.ts';
import { type CheckFailure, siteOf } from './check.ts';
import { functionReads } from './routing-reads.ts';
import type { LocalStack } from './stack.ts';
import { BACKSTAGE_ROUTES, probeReason } from './workers/protocol.ts';

/**
 * The routes that run the application's code for each request (`onDemandEntrypoints`). What one
 * answers is the application's own, so the check (`check.ts`) asks for none, and a build whose every
 * such route fails passes it. Each is named here, for whoever runs the check to know what is left.
 *
 * And of a Route Handler one thing is found out: whether its code loads. `next build` loaded it on
 * Node.js, and a package that needs a native addon, or makes code out of strings as it loads, does
 * so there and not in a Worker, where the route then answers 500 to everything. Next.js answers
 * `OPTIONS` itself for a handler that has none, once it has loaded the module, so that is what each
 * is asked: nothing of the application's runs but what runs whenever the route is first asked for,
 * or a handler of its own for a method that by its definition changes nothing.
 */

/** The method Next.js implements for a Route Handler that does not (`autoImplementMethods`). */
const LOADS = 'OPTIONS';
/** How long what a Function logs may take to get here once its answer has: they come apart. */
const LOGGED_MS = 100;
/** An error as a log has it, whatever is before it on its line: a mark of Next.js's, or the time. */
const ERROR_SAID = /(?<!\S)\S*Error\b.*/u;
const REDIRECTION_MIN = 300;
const BAD_REQUEST = 400;
const NOT_FOUND = 404;

const NOT_ASKED = 'runs for each request, and what it answers was not asked';
const LOADED = 'runs for each request: its code loads here, and what it answers was not asked';

export interface OnDemandResult {
  /** How many Route Handlers were asked whether they load, and said. */
  readonly checked: number;
  /** Those that do not. */
  readonly failures: readonly CheckFailure[];
  /** Every other route that runs for each request, and as much as was found out of it. */
  readonly notAsked: readonly CheckFailure[];
}

/** What every request here carries: the check's own agent, under the site's origin. */
function headersFor(stack: LocalStack): Record<string, string> {
  return forwarded(siteOf(stack, undefined), proverNavigation(DEFAULT_PROVER_AGENT));
}

/**
 * The path a Route Handler is asked at: its own, or that of a member no other route has. None where a
 * rule of `next.config` takes the request first, which may lead anywhere, another origin included.
 */
function askedAt(stack: LocalStack, { pathname }: Entrypoint): string | undefined {
  const { bundle, manifest } = stack;
  const dynamic = isTemplate(pathname);
  const spelled = dynamic
    ? validationPathnameFor(pathname, manifest)
    : requestedPathname(bundle, pathname);
  const requested = spelled === undefined ? undefined : requestPathOf(spelled);
  if (requested === undefined) {
    return undefined;
  }
  const url = new URL(requested, siteOf(stack, undefined));
  const headers = functionReads(url, headersFor(stack));
  // A route of one pathname is found ahead of the rules that come after the filesystem.
  return isReserved(manifest, url, headers, !dynamic) ? undefined : requested;
}

/** The last error a Function logged while it was asked, by its name and what it says, on one line. */
function causeIn(logged: readonly string[]): string | undefined {
  const said = logged.map((message) => ERROR_SAID.exec(message)?.[0]);
  const last = said.findLast((line) => line !== undefined);
  return last === undefined ? undefined : probeReason(last.trimEnd());
}

/**
 * What the Route Handler answers at `requested`: whether its code loads, and why not where it does
 * not. Nothing of either where the answer may be another's: a redirect, or that there is no such page.
 */
async function loading(
  stack: LocalStack,
  entry: Entrypoint,
  requested: string,
): Promise<{ readonly loads: boolean | undefined; readonly reason: string }> {
  const name = encodeURIComponent(functionOfEntrypoint(entry));
  const probe = `.${BACKSTAGE_ROUTES.function}${name}?path=${encodeURIComponent(requested)}`;
  const logged: string[] = [];
  const stop = stack.listen?.((message) => {
    logged.push(message);
  });
  try {
    const answer = await answerTo(new URL(probe, stack.backstage), {
      method: LOADS,
      headers: headersFor(stack),
      headersOnly: true,
    });
    const failure = typeof answer === 'string' ? answer : failureStatus(answer);
    if (failure !== undefined) {
      await after(LOGGED_MS);
      const cause = causeIn(logged);
      const why = `${failure} to ${LOADS}, which a Route Handler answers once its code has loaded`;
      return { loads: false, reason: cause === undefined ? why : `${why}: ${cause}` };
    }
    const { status } = answer as Exclude<typeof answer, string>;
    const own = status !== NOT_FOUND && (status < REDIRECTION_MIN || status >= BAD_REQUEST);
    return own ? { loads: true, reason: LOADED } : { loads: undefined, reason: NOT_ASKED };
  } finally {
    stop?.();
  }
}

/** A Route Handler of the application's own source: one of Go or Python has a module of its own kind. */
function isRouteHandler({ kind, runtime }: Entrypoint): boolean {
  return kind === 'app-route' && (runtime === undefined || runtime === 'edge');
}

/**
 * Every route of the stack's build that runs for each request, each Route Handler asked whether it
 * loads: one after another, so that what is logged meanwhile is of the one asked.
 */
export async function checkOnDemand(stack: LocalStack): Promise<OnDemandResult> {
  let checked = 0;
  const failures: CheckFailure[] = [];
  const notAsked: CheckFailure[] = [];
  for (const entry of onDemandEntrypoints(stack.bundle)) {
    const { pathname } = entry;
    const requested = isRouteHandler(entry) ? askedAt(stack, entry) : undefined;
    if (requested === undefined) {
      notAsked.push({ path: pathname, reason: NOT_ASKED });
      continue;
    }
    const { loads, reason } = await loading(stack, entry, requested);
    checked += loads === undefined ? 0 : 1;
    (loads === false ? failures : notAsked).push({ path: pathname, reason });
  }
  return { checked, failures, notAsked };
}
