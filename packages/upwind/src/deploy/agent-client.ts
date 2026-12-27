import { randomUUID } from 'node:crypto';

import { announcer, delivered, deployFetch, UndeliveredError } from './deploy-fetch.ts';
import { ProjectWriteUncertainError } from './project-lock.ts';
import { AGENT_CALL_HEADER, AGENT_HEADER, AGENT_PATHS } from './workers/protocol.ts';

/**
 * The deploy agent, as a deploy calls it: over HTTPS, at its `workers.dev` name, with the key the
 * deploy set for this run (`./workers/agent.ts`).
 *
 * Every call to it may be made twice: reads read; a write of a digest-named key finds the same
 * bytes; seeding a scope already seeded says so; a scope retired twice was retired once. So a call
 * whose answer does not come back, or is a 5xx or 429, is made again, a few times. One that does not
 * reach the agent is, for as long as a network may be gone (`delivered`).
 *
 * A 401 is made again only while the account says the agent's deployment is still the one this
 * run's upload made (`replaced`). An upload reaches the places `workers.dev` is answered from over
 * a few seconds rather than all at once, so after one place has taken the run's key, another still
 * running the version before it refuses that key with a 401 of its own — with only one run going.
 * Where the deployment has moved on, a 401 means another run has set a key of its own since this
 * one began, and the right thing for this run to do is stop.
 *
 * The agent marks every answer of its own (`AGENT_HEADER`). A 404 or a 500 without the mark is from a
 * place its `workers.dev` name has not reached yet: the call is made again for as long, and fails
 * after. Taken for an answer, the 404 would pass for a write that was made, or for a read of
 * something that is there and was said not to be. Cloudflare may answer with a 500 as well for an
 * agent it stopped half way, so one that ends a write leaves its outcome unknown (`project-lock.ts`).
 *
 * The agent's own 404 is nothing there, to a read; it answers no write with one. Its own 500 says
 * that a store or the cache failed it, as those made moments before it do until they too are
 * everywhere. That is waited out for as long: given up on, a first deploy leaves the project lock for
 * someone to delete by hand.
 */

const MAX_ATTEMPTS = 4;
const MAX_SAID = 500;
const FIRST_WAIT_MS = 500;
/** How long an agent just uploaded, or its new key, may take to reach everywhere on `workers.dev`. */
export const KEY_WAIT_MS = 120_000;
/**
 * How long what the agent is bound to may fail it, made as late as the agent itself. Thirty seconds
 * was too short on an account: after it, `seed-scope` was still answered with an `internal error` in 2
 * of the 61 first deploys of https://github.com/arkorlab/upwind/actions/runs/51728524661's second shard.
 */
export const FAILED_WAIT_MS = 120_000;
/** How often the agent is asked again meanwhile. */
export const KEY_POLL_MS = 2000;
const SECOND_MS = 1000;
const TOO_MANY_REQUESTS = 429;
const SERVER_ERROR = 500;
const UNAUTHORIZED = 401;
const NOT_FOUND = 404;

export interface AgentClient {
  readonly url: URL;
  /** The answer to a request, made again while it may be; nothing for what a read finds absent. */
  call(
    method: string,
    path: string,
    init?: { readonly body?: BodyInit; readonly headers?: Readonly<Record<string, string>> },
  ): Promise<Response | undefined>;
}

export interface AgentClientOptions {
  readonly url: URL;
  readonly key: string;
  readonly fetch?: typeof fetch | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly now?: (() => number) | undefined;
  /**
   * Whether the agent's deployment is no longer the one this run's upload made, as the account
   * says: asked of a 401, which a place still running the agent from before that upload answers
   * too. Without it, every 401 is taken as another run's key.
   */
  readonly replaced?: (() => Promise<boolean>) | undefined;
  /**
   * Whether a call waits for what is not everywhere yet, as it does unless told not to: a caller
   * that asks over and over, until a time of its own, has each call end with what it was answered.
   */
  readonly waits?: boolean | undefined;
}

/** What was said in the agent's place, or by it, for a message: Cloudflare says it in a whole page. */
async function refusedBy(response: Response, what: string): Promise<Error> {
  const said = (await response.text()).trim().slice(0, MAX_SAID);
  return new Error(`the deploy agent answered ${response.status} to ${what}: ${said}`);
}

function superseded(what: string): Error {
  return new Error(
    `the deploy agent no longer takes this run's key for ${what}: another deploy of the project has started since this one did`,
  );
}

/**
 * Why a 401 stops the call, or nothing where it is to be made again: where the account says the
 * agent's deployment is still this run's upload, and the call has not been refused for as long as a
 * new key may take to reach every place — counted from its first refusal, the time spent asking
 * included.
 */
async function afterRefusal(
  replaced: AgentClientOptions['replaced'],
  what: string,
  refusedFor: () => number,
): Promise<Error | undefined> {
  if (replaced === undefined) {
    return superseded(what);
  }
  let moved: boolean;
  try {
    moved = await replaced();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return new Error(
      `the deploy agent refused this run's key for ${what}, and whether another deploy of the project has started since could not be read: ${detail}`,
      { cause: error },
    );
  }
  if (moved) {
    return superseded(what);
  }
  return refusedFor() >= KEY_WAIT_MS
    ? new Error(
        `the deploy agent still refused this run's key for ${what} after ${String(KEY_WAIT_MS / SECOND_MS)} s, though its live deployment is this run's upload`,
      )
    : undefined;
}

function waitFor(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** The answer a call ends with — a response, or nothing for a 404 — where it is not made again. */
async function settled(response: Response, what: string): Promise<Response | undefined> {
  if (response.status === NOT_FOUND) {
    await response.body?.cancel();
    return undefined;
  }
  if (!response.ok) {
    throw await refusedBy(response, what);
  }
  return response;
}

/**
 * What an answer is waited out for, where it is: a place that does not have the run's key yet, one
 * that does not have the agent yet, or an agent that was failed by what it is bound to.
 */
type Awaited = 'agent' | 'binding' | 'key';

function awaitedOf(method: string, response: Response): Awaited | undefined {
  if (response.status === UNAUTHORIZED) {
    return 'key';
  }
  const own = response.headers.has(AGENT_HEADER);
  if (response.status === SERVER_ERROR) {
    return own ? 'binding' : 'agent';
  }
  return response.status === NOT_FOUND && !(own && method === 'GET') ? 'agent' : undefined;
}

function askedAgain(response: Response): boolean {
  return response.status === TOO_MANY_REQUESTS || response.status >= SERVER_ERROR;
}

export function agentClient(options: AgentClientOptions): AgentClient {
  const send = options.fetch ?? deployFetch;
  const sleep = options.sleep ?? waitFor;
  const now = options.now ?? Date.now;
  const again = announcer(now);
  /** One attempt of a call: what the agent answered, or nothing where no answer came back. */
  const attempt = async (
    id: string,
    method: string,
    path: string,
    init: Parameters<AgentClient['call']>[2] = {},
  ): Promise<{ readonly response: Response | undefined; readonly error: unknown }> => {
    const once = (): Promise<Response> => {
      return send(new URL(path, options.url), {
        method,
        headers: {
          ...init.headers,
          authorization: `Bearer ${options.key}`,
          [AGENT_CALL_HEADER]: id,
        },
        body: init.body ?? null,
      });
    };
    try {
      const response = await (options.waits === false
        ? once()
        : delivered(once, { sleep, now, again }));
      return { response, error: undefined };
    } catch (error) {
      return { response: undefined, error };
    }
  };
  /**
   * Wait before a call is made again for something not everywhere yet, or throw where it is not to
   * be: `since` holds when the call first met each, which is waited out for so long.
   */
  const waitOut = async (
    awaited: Awaited,
    response: Response,
    what: string,
    since: Map<Awaited, number>,
  ): Promise<void> => {
    const first = since.get(awaited) ?? now();
    since.set(awaited, first);
    if (awaited === 'key') {
      await response.body?.cancel();
      const stopped = await afterRefusal(options.replaced, what, () => now() - first);
      if (stopped !== undefined) {
        throw stopped;
      }
    } else if (now() - first >= (awaited === 'binding' ? FAILED_WAIT_MS : KEY_WAIT_MS)) {
      throw await refusedBy(response, what);
    } else {
      await response.body?.cancel();
    }
    await sleep(KEY_POLL_MS);
  };
  /**
   * Say that a call got no answer and is made again, or throw where it is not: one that was not
   * delivered has been already, for as long as it is worth.
   */
  const unanswered = (what: string, error: unknown, last: boolean): void => {
    const why = error instanceof Error ? error.message : String(error);
    const said = `the deploy agent did not answer ${what}: ${why}`;
    if (last || error instanceof UndeliveredError) {
      throw new Error(said, { cause: error });
    }
    if (options.waits !== false) {
      again(said);
    }
  };
  return {
    url: options.url,
    async call(method, path, init = {}) {
      const what = `${method} ${path}`;
      const id = randomUUID();
      // Counted apart: what is not everywhere yet is not a call that failed.
      let failures = 0;
      const since = new Map<Awaited, number>();
      for (;;) {
        const { response, error } = await attempt(id, method, path, init);
        if (error instanceof ProjectWriteUncertainError) {
          throw error;
        }
        const awaited =
          response === undefined || options.waits === false
            ? undefined
            : awaitedOf(method, response);
        if (response !== undefined && awaited !== undefined) {
          await waitOut(awaited, response, what, since);
          continue;
        }
        failures += 1;
        const last = failures >= MAX_ATTEMPTS;
        if (response === undefined) {
          unanswered(what, error, last);
        } else if (last || !askedAgain(response)) {
          return settled(response, what);
        }
        await response?.body?.cancel();
        await sleep(FIRST_WAIT_MS * 2 ** (failures - 1));
      }
    },
  };
}

/** Whether the agent takes the key: what a deploy waits for after setting one. */
export async function agentTakesKey(agent: AgentClient): Promise<boolean> {
  try {
    return (await agent.call('GET', AGENT_PATHS.health)) !== undefined;
  } catch {
    return false;
  }
}
