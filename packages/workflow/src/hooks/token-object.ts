import { DurableObject } from 'cloudflare:workers';

import type { HookTokenObject, TokenClaim, WorkflowEnv } from '../env.ts';
import type { TokenOwner } from '../protocol.ts';
import { SchemaOnDemand } from '../schema-on-demand.ts';
import { MINUTE_MS } from '../time.ts';

/**
 * Who holds a hook token: one object for each token of the project's, named by it.
 *
 * A token is held by one hook at a time — `createHook({ token })` with one that another run holds is
 * a conflict the workflow sees — and a run's object knows its own hooks alone, so a token is settled
 * here, one claim after another. The run that holds a hook gives the token back once the hook is
 * disposed of, or the run has ended.
 *
 * A token is taken before its hook is written, so a write that failed in between leaves a claim that
 * no hook stands behind. Whoever asks for the token next asks the run that holds it whether it has
 * the hook, and takes the token over where it does not. Nothing is done about a claim nobody asks
 * about: it holds one row, and wakes nobody.
 */

/**
 * How long a claim with no hook behind it is taken for one still being written, rather than for one
 * left behind: many times what the call after it takes. Taken over sooner, two hooks would hold it.
 */
const BEING_WRITTEN_MS = MINUTE_MS;

const STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS owner (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    run_id TEXT NOT NULL,
    hook_id TEXT NOT NULL,
    claimed_at INTEGER NOT NULL
  )`,
];

interface OwnerRow extends Record<string, SqlStorageValue> {
  run_id: string;
  hook_id: string;
  claimed_at: number;
}

interface Owner extends TokenOwner {
  readonly claimedAt: number;
}

function isSame(owner: TokenOwner, other: TokenOwner): boolean {
  return owner.runId === other.runId && owner.hookId === other.hookId;
}

export class WorkflowHookToken extends DurableObject<WorkflowEnv> implements HookTokenObject {
  readonly #sql: SchemaOnDemand;

  constructor(ctx: DurableObjectState, env: WorkflowEnv) {
    super(ctx, env);
    this.#sql = new SchemaOnDemand(ctx.storage, { statements: STATEMENTS, probe: 'owner' });
  }

  #owner(): Owner | undefined {
    const row = this.#sql.rows<OwnerRow>('SELECT run_id, hook_id, claimed_at FROM owner')[0];
    return row === undefined
      ? undefined
      : { runId: row.run_id, hookId: row.hook_id, claimedAt: row.claimed_at };
  }

  #give(claimant: TokenOwner): TokenClaim {
    this.#sql.exec(
      `INSERT INTO owner (id, run_id, hook_id, claimed_at) VALUES (1, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET run_id = excluded.run_id, hook_id = excluded.hook_id,
         claimed_at = excluded.claimed_at`,
      claimant.runId,
      claimant.hookId,
      Date.now(),
    );
    return { kind: 'claimed' };
  }

  owner(): Promise<TokenOwner | undefined> {
    const owner = this.#owner();
    return Promise.resolve(owner && { runId: owner.runId, hookId: owner.hookId });
  }

  /** Take the token, or say who holds it. A hook that asks for its own again has it. */
  claim(claimant: TokenOwner): Promise<TokenClaim> {
    const owner = this.#owner();
    return Promise.resolve(
      owner === undefined || isSame(owner, claimant)
        ? this.#give(claimant)
        : { kind: 'held', owner: { runId: owner.runId, hookId: owner.hookId } },
    );
  }

  /**
   * Take the token from `stale`, whose run says it does not hold it: at once where the run says the
   * hook is `gone` for good, and otherwise only once the claim is past being written. Whoever else
   * took it meanwhile holds it.
   */
  takeOver(claimant: TokenOwner, stale: TokenOwner, gone: boolean): Promise<TokenClaim> {
    const owner = this.#owner();
    if (owner === undefined || !isSame(owner, stale)) {
      return this.claim(claimant);
    }
    const left = gone || Date.now() - owner.claimedAt >= BEING_WRITTEN_MS;
    return Promise.resolve(left ? this.#give(claimant) : { kind: 'held', owner: stale });
  }

  /** Give the token back, if `holder` has it, and with it all this object stores. */
  async release(holder: TokenOwner): Promise<void> {
    const owner = this.#owner();
    if (owner !== undefined && isSame(owner, holder)) {
      await this.ctx.storage.deleteAll();
      this.#sql.forget();
    }
  }
}
