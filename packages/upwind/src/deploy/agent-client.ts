import { ProjectWriteUncertainError } from './project-lock.ts';
import { AGENT_PATHS } from './workers/protocol.ts';

/**
 * The deploy agent, as a deploy calls it: over HTTPS, at its `workers.dev` name, with the key the
 * deploy set for this run (`./workers/agent.ts`).
 *
 * Every call to it may be made twice: reads read; a write of a digest-named key finds the same
 * bytes; seeding a scope already seeded says so; a scope retired twice was retired once. So a call
 * that does not reach the agent, or that it answers with a 5xx or 429, is made again, a few times.
 *
 * A 401 is made again only while the account says the agent's deployment is still the one this
 * run's upload made (`replaced`). An upload reaches the places `workers.dev` is answered from over
 * a few seconds rather than all at once, so after one place has taken the run's key, another still
 * running the version before it refuses that key with a 401 of its own — with only one run going.
 * Where the deployment has moved on, a 401 means another run has set a key of its own since this
 * one began, and the right thing for this run to do is stop.
 *
 * A 404 is nothing there only to a read. The agent answers no write with one, so a write's is from a
 * place its `workers.dev` name has not reached yet, where nothing was written: it is made again for
 * as long, and fails the call after, since taken for an answer it would leave out what it sent.
 */

const MAX_ATTEMPTS = 4;
const FIRST_WAIT_MS = 500;
/** How long an agent just uploaded, or its new key, may take to reach everywhere on `workers.dev`. */
export const KEY_WAIT_MS = 120_000;
/** How often the agent is asked again meanwhile. */
export const KEY_POLL_MS = 2000;
const SECOND_MS = 1000;
const TOO_MANY_REQUESTS = 429;
const SERVER_ERROR = 500;
const UNAUTHORIZED = 401;
const NOT_FOUND = 404;

export interface AgentClient {
  readonly url: URL;
  /** The answer to a request, made again while it may be; nothing for a read's 404. */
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
}

/** What the agent said, for a message. */
async function refusedBy(response: Response, what: string): Promise<Error> {
  return new Error(
    `the deploy agent answered ${response.status} to ${what}: ${await response.text()}`,
  );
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

/** Whether the answer is that of a place the agent's upload, or its name, has not reached yet. */
function notReached(method: string, response: Response): boolean {
  return response.status === UNAUTHORIZED || (method !== 'GET' && response.status === NOT_FOUND);
}

function askedAgain(response: Response | undefined): boolean {
  return (
    response === undefined ||
    response.status === TOO_MANY_REQUESTS ||
    response.status >= SERVER_ERROR
  );
}

export function agentClient(options: AgentClientOptions): AgentClient {
  const send = options.fetch ?? fetch;
  const sleep = options.sleep ?? waitFor;
  const now = options.now ?? Date.now;
  /** One attempt: what the agent answered, or nothing where it could not be reached. */
  const attempt = async (
    method: string,
    path: string,
    init: Parameters<AgentClient['call']>[2] = {},
  ): Promise<{ readonly response: Response | undefined; readonly error: unknown }> => {
    try {
      const response = await send(new URL(path, options.url), {
        method,
        headers: { ...init.headers, authorization: `Bearer ${options.key}` },
        body: init.body ?? null,
      });
      return { response, error: undefined };
    } catch (error) {
      return { response: undefined, error };
    }
  };
  /**
   * Wait before a call is made again to a place the upload has not reached, or throw where it is not
   * to be: `since` holds when the call first met each status, which is waited out for so long.
   */
  const waitToReach = async (
    response: Response,
    what: string,
    since: Map<number, number>,
  ): Promise<void> => {
    const first = since.get(response.status) ?? now();
    since.set(response.status, first);
    if (response.status === UNAUTHORIZED) {
      await response.body?.cancel();
      const stopped = await afterRefusal(options.replaced, what, () => now() - first);
      if (stopped !== undefined) {
        throw stopped;
      }
    } else if (now() - first >= KEY_WAIT_MS) {
      throw await refusedBy(response, what);
    } else {
      await response.body?.cancel();
    }
    await sleep(KEY_POLL_MS);
  };
  return {
    url: options.url,
    async call(method, path, init = {}) {
      const what = `${method} ${path}`;
      // Counted apart: a place the upload has not reached yet is not a call that failed.
      let failures = 0;
      const since = new Map<number, number>();
      for (;;) {
        const { response, error } = await attempt(method, path, init);
        if (error instanceof ProjectWriteUncertainError) {
          throw error;
        }
        if (response !== undefined && notReached(method, response)) {
          await waitToReach(response, what, since);
          continue;
        }
        failures += 1;
        const last = failures >= MAX_ATTEMPTS;
        if (last && response === undefined) {
          throw new Error(`the deploy agent could not be reached for ${what}`, { cause: error });
        }
        if (response !== undefined && (last || !askedAgain(response))) {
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
