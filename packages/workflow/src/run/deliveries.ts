import type { WorkflowEnv } from '../env.ts';
import { detailOf, type Logger } from '../logger.ts';
import { WORKFLOW_DISPATCH_BINDING } from '../protocol.ts';
import { projectStub } from '../stubs.ts';
import {
  againAfterMs,
  type Answer,
  deliver,
  DELIVERY_FAILED,
  DEPLOYMENT_RETIRED,
  longMissing,
} from './delivery.ts';
import type { Delivery, RunQueue } from './queue.ts';
import type { RunTables } from './tables.ts';

/**
 * The deliveries of a run's messages, each made and seen to its end: what came of one
 * (`delivery.ts`) decides whether its message is done with, goes again, or ends the run.
 */
export class Deliveries {
  readonly #env: WorkflowEnv;
  readonly #tables: RunTables;
  readonly #queue: RunQueue;
  /** Ends the run under an error code of the World's own. */
  readonly #failRun: (errorCode: string) => void;

  constructor(
    env: WorkflowEnv,
    tables: RunTables,
    queue: RunQueue,
    failRun: (errorCode: string) => void,
  ) {
    this.#env = env;
    this.#tables = tables;
    this.#queue = queue;
    this.#failRun = failRun;
  }

  /** What becomes of a message once its delivery came to something. */
  async #settle(delivery: Delivery, answer: Answer, logger: Logger): Promise<void> {
    const { deploymentId, key } = delivery;
    if (answer.kind === 'taken' || this.#tables.over()) {
      this.#queue.taken(key, Date.now());
      return;
    }
    if (answer.kind === 'wanted') {
      const now = Date.now();
      this.#queue.wanted(key, now + answer.afterMs, now);
      return;
    }
    const missing = answer.kind === 'missing';
    const gone =
      missing && longMissing(delivery) && !(await projectStub(this.#env).holds(deploymentId));
    const now = Date.now();
    const afterMs = gone ? undefined : againAfterMs(answer.kind, delivery);
    if (afterMs === undefined) {
      logger.error('delivery given up', { deploymentId, attempt: delivery.attempt, missing });
      this.#failRun(missing ? DEPLOYMENT_RETIRED : DELIVERY_FAILED);
      this.#queue.taken(key, now);
    } else if (missing) {
      this.#queue.missed(key, now + afterMs, now);
    } else {
      this.#queue.again(key, now + afterMs, now);
    }
  }

  /** Make a delivery that has begun (`RunQueue.begin`), and see to its message. */
  async make(delivery: Delivery, logger: Logger): Promise<void> {
    const answer = await deliver(this.#env[WORKFLOW_DISPATCH_BINDING], delivery, logger);
    try {
      await this.#settle(delivery, answer, logger);
    } catch (error) {
      // The project could not be asked about a deployment, or the rows not be written: the message
      // goes again, as one whose delivery came to nothing.
      logger.warn('delivery not settled', { detail: detailOf(error) });
      const now = Date.now();
      this.#queue.again(delivery.key, now + (againAfterMs('unanswered', delivery) ?? 0), now);
    }
  }
}
