import { gateFor, type ProjectManifest, type RouteGate } from '@stayingupwind/core/manifest';
import { PatternBudgetExceededError } from '@stayingupwind/core/request';

import { notFoundResponse, serviceUnavailableResponse } from './responses.ts';

/**
 * Why a request of a deployment that declares a gate was answered 503 where no route could be found
 * for it within what the request may spend testing the application's patterns (`budgetPatterns`): it
 * may be of a gated route, and is answered as one whose gate did not answer, never handed on as
 * though it had none.
 */
const GATE_PATTERN_BUDGET = 'gate-pattern-budget';
/**
 * Why one was answered 404: its path may be read as a page of any of several gated routes
 * (`UndecidedGate`), and the gate of one does not answer for a page of another.
 */
const GATE_UNDECIDED = 'gate-undecided';

/**
 * The edge's answer to a request whose route cannot be found in time (`GATE_PATTERN_BUDGET`): a
 * request of the route itself (`gateOf`), and one for an image whose source it may be
 * (`routeHostedImage`).
 */
export function gateBudgetSpent(): Response {
  return serviceUnavailableResponse(GATE_PATTERN_BUDGET);
}

/**
 * The gate of the route that serves a request (`gateFor`), or the edge's answer where no one gate
 * answers for it (`GATE_UNDECIDED`), and where no route can be found for it in time
 * (`gateBudgetSpent`).
 */
export function gateOf(
  manifest: ProjectManifest,
  url: URL,
  headers: Headers,
): RouteGate | Response | undefined {
  try {
    const gate = gateFor(manifest, url, headers);
    return gate !== undefined && 'undecided' in gate ? notFoundResponse(GATE_UNDECIDED) : gate;
  } catch (error) {
    if (!(error instanceof PatternBudgetExceededError)) {
      throw error;
    }
    return gateBudgetSpent();
  }
}
