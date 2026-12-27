import type { WorkflowEnv } from '../env.ts';
import type { EventData } from '../events.ts';
import { deploymentUnavailable } from '../failures.ts';
import { projectStub } from '../stubs.ts';
import { SECOND_MS } from '../time.ts';
import type { RunTables } from './tables.ts';

/**
 * How long the project's word that a run may start is acted on. A deployment being taken down asks a
 * run that was let in more than a minute ago whether it came to be (`WorkflowProject.retire`), and
 * takes its absence for good: one made after that would have no Function to run on.
 */
const ADMITTED_FOR_SECONDS = 30;
const ADMITTED_FOR_MS = ADMITTED_FOR_SECONDS * SECOND_MS;

/** The start a `run_created`, or a first turn's copy of one, is of. */
export interface Start {
  readonly deploymentId: string;
  readonly workflowName: string;
}

/** The project being asked whether a run may start. */
interface Asked {
  readonly start: Start;
  readonly at: number;
  readonly answer: Promise<boolean>;
}

export function startOf(data: EventData | undefined): Start {
  return {
    deploymentId: String(data?.['deploymentId']),
    workflowName: String(data?.['workflowName']),
  };
}

/**
 * A run's start, let in by the project before anything is made of it: the project lists the run from
 * then on, and a deployment that is being taken down waits for every run it let in.
 *
 * `start()` writes the run and queues its first turn at once, and the project is asked one time for
 * the two of them.
 */
export class Admission {
  readonly #env: WorkflowEnv;
  readonly #tables: RunTables;
  #asked: Asked | undefined;

  constructor(env: WorkflowEnv, tables: RunTables) {
    this.#env = env;
    this.#tables = tables;
  }

  #ask(runId: string, start: Start): Asked {
    if (this.#asked?.start.deploymentId !== start.deploymentId) {
      const answer = projectStub(this.#env).admit({ runId, ...start });
      this.#asked = { start, at: Date.now(), answer };
    }
    return this.#asked;
  }

  /** Refuse a start on a deployment that takes none; a run that is there was let in before. */
  async require(runId: string, start: Start): Promise<void> {
    const startOn = this.#tables.unmade()?.startOn;
    if (startOn === start.deploymentId || this.#tables.run() !== undefined) {
      return;
    }
    const asked = this.#ask(runId, start);
    try {
      const admitted = await asked.answer;
      // Made while the project was asked, by the other of the two: this is a repeat of that one.
      if (this.#tables.run() !== undefined) {
        return;
      }
      if (!admitted) {
        throw deploymentUnavailable(start.deploymentId);
      }
      if (Date.now() - asked.at > ADMITTED_FOR_MS) {
        throw new Error('the project took too long to let the run start');
      }
    } finally {
      if (this.#asked === asked) {
        this.#asked = undefined;
      }
    }
  }
}
