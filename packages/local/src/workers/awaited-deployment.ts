import { serviceUnavailableResponse } from '@stayingupwind/edge/handlers/responses';
import { logWarn } from '@stayingupwind/edge/observability/logger';

/**
 * The deployment a stack's edge waits for before it answers anything. A stack's Workers run before
 * the build is deployed to them — what a deployment is staged in is their own stores, reached
 * through the stack's agent — and the site's socket is part of what they are started with, so the
 * edge can be asked while there is no pointer for it to serve yet. The standalone edge reads that
 * as a site with no deployment: `404`, and the absence held in the isolate for the pointer's TTL
 * (`absentPointers`, in the edge's memory). That is right for a deployed edge whose key names
 * nothing, and here it kept a stack that was asked a moment too early answering `404` for ten
 * seconds after its deployment was in place — to every request, the first its own command asks of
 * it among them.
 *
 * So a request that comes before the pointer is held until the pointer is written, and the
 * standalone edge is never asked about a key that holds nothing yet. Held rather than refused: a
 * browser pointed at a stack as it starts shows the page a moment later, where a `503` would have
 * to be reloaded by hand. No Worker's environment or runtime types are read here, so that the wait
 * can be run against a clock that is not the runtime's.
 */

/**
 * How often a held request asks again whether the pointer is written. The stores are on this
 * machine and a read of one is cheap, so this is only how much later than the deployment a held
 * request may be answered.
 */
const ASK_EVERY_MS = 50;
/**
 * How long a request is held at most. Not what ends the wait where a stack fails to deploy: that
 * stack is disposed, and its runtime — every request it holds — goes with it. This bounds the wait
 * on a stack that is still deploying, which takes as long as the build has files to stage: well
 * past the seconds a large build takes, and short of what a client waits for an answer by default.
 */
const HELD_AT_MOST_MS = 30_000;
/** How long one read of the store is waited for before it is made again: the edge's own budget. */
const READ_AT_MOST_MS = 2000;
/** How soon a request the edge gave up holding is told to ask again, in seconds. */
const RETRY_AFTER_SECONDS = '1';

/** What the wait tells the time by and sleeps on. */
export interface WaitClock {
  now(): number;
  wait(ms: number): Promise<unknown>;
}

export class AwaitedDeployment {
  readonly #clock: WaitClock;
  #seen = false;

  constructor(clock: WaitClock) {
    this.#clock = clock;
  }

  /**
   * Whether the deployment is in place, waited for where it is not yet: `written` asked until it
   * says so, or until the request has been held as long as one is (`HELD_AT_MOST_MS`). Each request
   * asks for itself rather than sharing one wait, since a promise made for one request is not
   * another's to wait on in a Worker.
   *
   * Seen once, it is never asked about again: a stack writes its pointer and nothing takes it away,
   * so a stack that serves pays one read for this, on the first request its isolate takes.
   */
  async inPlace(written: () => Promise<boolean>): Promise<boolean> {
    const until = this.#clock.now() + HELD_AT_MOST_MS;
    for (;;) {
      // Looked at again after each wait: another request's read may have found it meanwhile.
      if (this.#seen || (await written())) {
        this.#seen = true;
        return true;
      }
      if (this.#clock.now() >= until) {
        return false;
      }
      await this.#clock.wait(ASK_EVERY_MS);
    }
  }
}

/** What an edge's environment says of where its pointer is: pinned on it, or kept under a key. */
export interface PointerPlace {
  readonly POINTER?: string | undefined;
  readonly POINTER_KEY?: string | undefined;
  readonly EDGE_STATE: { get(key: string): Promise<string | null> };
}

/** What `read` comes to, or nothing where it fails or has not come back within `ms`. */
async function answeredWithin(
  read: () => Promise<string | null>,
  ms: number,
): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(reject, ms, new Error('the read did not come back'));
  });
  try {
    return await Promise.race([read(), late]);
  } catch (error) {
    logWarn('the pointer could not be read', {
      detail: error instanceof Error ? error.message : String(error),
    });
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Whether the pointer an edge reads is written. There is one to wait for only where the edge reads
 * a key the stack writes once it has deployed (`POINTER_KEY`): an edge given its pointer pinned,
 * or given neither, is the standalone edge's to answer as it stands.
 *
 * A read that fails, or does not come back (`READ_AT_MOST_MS`), found no pointer, and is made again
 * with the next look. It is never the standalone edge's to make instead: its own read may find that
 * there is none yet, and it would remember that past the deployment.
 */
export async function pointerWritten(env: PointerPlace): Promise<boolean> {
  const { POINTER_KEY: key, EDGE_STATE: state } = env;
  if (key === undefined || env.POINTER !== undefined) {
    return true;
  }
  return (await answeredWithin(() => state.get(key), READ_AT_MOST_MS)) !== null;
}

/** The isolate's own deployment, waited for by the runtime's clock. */
const deployment = new AwaitedDeployment({
  now: () => Date.now(),
  wait: (ms) => {
    return new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  },
});

/**
 * What a request to the stack's edge is answered before the stack has deployed to it, held first
 * for as long as one is (`AwaitedDeployment`): nothing once the deployment is in place, which the
 * edge then serves the request from. A request given up on is told that the edge cannot answer yet
 * and to ask again — never the `404` of a site with no deployment, which is not what a stack still
 * deploying is, and which a client would be right to take for final.
 */
export async function answeredBeforeDeployed(env: PointerPlace): Promise<Response | undefined> {
  if (await deployment.inPlace(() => pointerWritten(env))) {
    return undefined;
  }
  const response = serviceUnavailableResponse('pointer-pending');
  response.headers.set('retry-after', RETRY_AFTER_SECONDS);
  return response;
}
