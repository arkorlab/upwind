import { worldError, type WorldRefusalError } from '../failures.ts';
import {
  type HookTokenCalls,
  objectOf,
  type ProjectCalls,
  projectObjectOf,
  type RunCalls,
  type WorkflowNamespaces,
  type WorldOutcome,
} from '../protocol.ts';

/**
 * A deployment's calls of the World, and what is made of one that fails.
 *
 * What the World refuses is an answer, thrown as the SDK's own error of that name. What fails besides
 * is a fault — the object restarted under the call, as it is when a deploy brings a newer World, or
 * the connection to it was lost — and says nothing of whether the call took effect. A call that may
 * be made twice is made again. What is left of one is thrown as the SDK knows a World that could not
 * be reached, which has the delivery it happened in made again; as an error of any other name it
 * would pass for the application's own, and fail the run.
 */

/** The tries of one call that may be repeated: four, over two seconds. */
const TRIES = 4;
/** What the second waits; each after it waits four times as long as the one before. */
const FIRST_WAIT_MS = 100;
const WAIT_GROWTH = 4;

const UNAVAILABLE = 503;

/** An error as the SDK's `X.is(error)` tells it: by its name. */
function named(name: string, message: string, fields: Readonly<Record<string, unknown>>): Error {
  const error = new Error(message);
  Object.defineProperty(error, 'name', {
    value: name,
    writable: true,
    configurable: true,
    enumerable: false,
  });
  return Object.assign(error, fields);
}

/** A refusal of the World's, as the SDK's error of its name with the fields that one carries. */
export function refusalOf({ failure }: Pick<WorldRefusalError, 'failure'>): Error {
  const { message, name, ...fields } = failure;
  return named(
    name,
    message,
    Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)),
  );
}

/** A refusal of the client's own, of a call that is never made. */
export function refused(message: string, status: number): Error {
  return refusalOf(worldError(message, { status }));
}

/** The World could not be reached, or broke off: worth trying again, as the SDK reads these fields. */
function unreachable(error: unknown): Error {
  const detail = error instanceof Error ? error.message : String(error);
  return named('WorkflowWorldError', `The workflow World did not answer: ${detail}`, {
    status: UNAVAILABLE,
    code: 'TRANSPORT',
    cause: error,
  });
}

/**
 * Whether Cloudflare says that the object has more to do than it can, which more calls would only
 * make worse. It marks what may pass by itself as well (`retryable`), but not all of it: what an
 * object that was reset leaves its callers with carries no mark at all.
 */
function isOverloaded(error: unknown): boolean {
  return (error as { readonly overloaded?: unknown } | null)?.overloaded === true;
}

async function pause(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  setTimeout(() => {
    resolve(undefined);
  }, ms);
  await promise;
}

/** What `make` answers, called again while it fails, for one that may be. */
async function answerOf<T>(make: () => Promise<T>, repeatable: boolean): Promise<T> {
  for (let retries = 0; ; retries += 1) {
    try {
      return await make();
    } catch (error) {
      if (!repeatable || retries === TRIES - 1 || isOverloaded(error)) {
        throw unreachable(error);
      }
    }
    await pause(FIRST_WAIT_MS * WAIT_GROWTH ** retries);
  }
}

function valueOf<T>(outcome: WorldOutcome<T>): T {
  if (outcome.ok) {
    return outcome.value;
  }
  throw refusalOf(outcome);
}

/** The calls a client makes, each of the object its subject is kept in. */
export class Calls {
  /** Read by every call: a Function has its bindings only once a request reached it. */
  readonly #connect: () => WorkflowNamespaces;

  constructor(connect: () => WorkflowNamespaces) {
    this.#connect = connect;
  }

  /** Ask a run's object; `repeatable` unless the call would do its work a second time. */
  async run<T>(
    runId: string,
    work: (run: RunCalls) => Promise<WorldOutcome<T>>,
    repeatable = true,
  ): Promise<T> {
    const namespace = this.#connect().run;
    return valueOf(await answerOf(() => work(objectOf(namespace, runId)), repeatable));
  }

  token<T>(token: string, work: (hookToken: HookTokenCalls) => Promise<T>): Promise<T> {
    const namespace = this.#connect().hookToken;
    return answerOf(() => work(objectOf(namespace, token)), true);
  }

  project<T>(work: (project: ProjectCalls) => Promise<T>): Promise<T> {
    const namespace = this.#connect().project;
    return answerOf(() => work(projectObjectOf(namespace)), true);
  }

  async projectValue<T>(work: (project: ProjectCalls) => Promise<WorldOutcome<T>>): Promise<T> {
    return valueOf(await this.project(work));
  }
}
