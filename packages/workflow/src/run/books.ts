import type { WorkflowEnv } from '../env.ts';
import { detailOf, type Logger } from '../logger.ts';
import { projectStub, tokenStub } from '../stubs.ts';
import { MINUTE_MS, SECOND_MS } from '../time.ts';
import type { RunTables } from './tables.ts';

/**
 * What a run owes elsewhere: word of its status to the project's list of runs, and to whoever asks
 * next for the token of a hook it no longer holds, the token.
 *
 * Neither is written down as a task of its own. A run's row says how many changes of its status the
 * project was told of, and a hook's whether its token was given back, in the same write that made it
 * owed; so what is left to do is read off them, whatever became of the object that began it.
 */

/** How long what is owed may wait for the object that owes it, before its alarm sees to it. */
const LEFT_MS = MINUTE_MS;
const RETRY_SECONDS = 5;
const RETRY_MS = RETRY_SECONDS * SECOND_MS;
const LONGEST_RETRY_MINUTES = 15;
const LONGEST_RETRY_MS = LONGEST_RETRY_MINUTES * MINUTE_MS;

/** Tokens given back at once, each a call of its own, and how many in a row before a rest. */
const TOKENS_AT_ONCE = 6;
const TOKEN_ROUNDS = 100;

export class Books {
  readonly #env: WorkflowEnv;
  readonly #tables: RunTables;
  /** Whether a token is owed, once that was looked up: a run may have had hooks by the thousand. */
  #tokensOwed: boolean | undefined;
  #failures = 0;
  #retryAt = 0;
  #settling = false;

  constructor(env: WorkflowEnv, tables: RunTables) {
    this.#env = env;
    this.#tables = tables;
  }

  #owesReport(): boolean {
    const run = this.#tables.run();
    return run !== undefined && run.told < run.changes;
  }

  #owesTokens(): boolean {
    this.#tokensOwed ??= this.#tables.owedTokens(1, Date.now()).length > 0;
    return this.#tokensOwed;
  }

  /** Tell the project how the run stands, again if that changed while it was told. */
  async #report(): Promise<void> {
    while (this.#owesReport()) {
      const run = this.#tables.run();
      if (run === undefined) {
        return;
      }
      const { deploymentId, runId, status, workflowName } = run.entity;
      const revision = run.changes;
      await projectStub(this.#env).report({ deploymentId, revision, runId, status, workflowName });
      const now = this.#tables.run();
      if (now !== undefined && now.told < revision) {
        this.#tables.putRun({ ...now, told: revision });
      }
    }
  }

  async #giveTokensBack(): Promise<void> {
    for (let round = 0; round < TOKEN_ROUNDS && this.#owesTokens(); round += 1) {
      const runId = this.#tables.run()?.entity.runId;
      const owed = this.#tables.owedTokens(TOKENS_AT_ONCE, Date.now());
      if (runId === undefined || owed.length === 0) {
        this.#tokensOwed = false;
        return;
      }
      await Promise.all(
        owed.map(async ({ hookId, token }) => {
          await tokenStub(this.#env, token).release({ runId, hookId });
          this.#tables.tokenGivenBack(hookId);
        }),
      );
    }
  }

  /**
   * A hook was disposed of, or the run ended and its hooks with it, or is to be deleted, and those
   * that were kept past its end with it. Nothing wakes the object when the time of one of these is
   * up: whoever asks for its token next is told that it is free (`hookState`).
   */
  tokensChanged(): void {
    this.#tokensOwed = undefined;
  }

  owes(): boolean {
    return this.#owesReport() || this.#owesTokens();
  }

  /** Whether what is owed is to be seen to by `now`, rather than waiting out a failure. */
  due(now: number): boolean {
    return this.#retryAt <= now && this.owes();
  }

  /** When the object is to be woken for what it owes, if whoever is at it now does not finish. */
  wakeAt(now: number): number | undefined {
    if (!this.owes()) {
      return undefined;
    }
    return this.#retryAt > now ? this.#retryAt : now + LEFT_MS;
  }

  /** See to all of it. What fails is left owed, and tried again after a while. */
  async settle(logger: Logger): Promise<void> {
    if (this.#settling) {
      return;
    }
    this.#settling = true;
    try {
      await this.#report();
      await this.#giveTokensBack();
      this.#failures = 0;
      this.#retryAt = 0;
    } catch (error) {
      this.#retryAt = Date.now() + Math.min(RETRY_MS * 2 ** this.#failures, LONGEST_RETRY_MS);
      this.#failures += 1;
      logger.warn('bookkeeping failed', { failures: this.#failures, detail: detailOf(error) });
    } finally {
      this.#settling = false;
    }
  }
}
