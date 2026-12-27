import type { TokenClaim, WorkflowEnv } from '../env.ts';
import { hasEnded } from '../events.ts';
import { requireFreshLeave } from '../grants.ts';
import type { TokenOwner } from '../protocol.ts';
import { runStub, tokenStub } from '../stubs.ts';
import type { RunTables } from './tables.ts';

/** What came of asking for a new hook's token. */
export interface Claimed {
  /** The token was taken for the hook, and goes back where the hook is not made after all. */
  readonly taken: boolean;
  /** The run whose hook holds it, which the write of the new one puts in the log as a conflict. */
  readonly holder?: string;
}

/** What the token's object answered, and a token it gave only where that was not too long in coming. */
async function asked(ask: () => Promise<TokenClaim>): Promise<TokenClaim> {
  const at = Date.now();
  const claim = await ask();
  if (claim.kind === 'claimed') {
    requireFreshLeave(at);
  }
  return claim;
}

/**
 * Take a new hook's token, unless another hook holds it. A holder is asked whether it still does,
 * since a run gives its tokens back only after its hook is gone.
 */
export async function claimToken(
  env: WorkflowEnv,
  tables: RunTables,
  { hookId, runId, token }: TokenOwner & { readonly token: string },
): Promise<Claimed> {
  const run = tables.run();
  if (run === undefined || hasEnded(run.entity) || tables.hadHook(hookId)) {
    // The write is refused, whoever holds the token.
    return { taken: false };
  }
  const stub = tokenStub(env, token);
  const first = await asked(() => stub.claim({ runId, hookId }));
  if (first.kind === 'claimed') {
    return { taken: true };
  }
  const { owner } = first;
  const state =
    owner.runId === runId
      ? tables.hookState(owner.hookId, token, Date.now())
      : await runStub(env, owner.runId).hookState(owner.hookId, token);
  if (state === 'held') {
    return { taken: false, holder: owner.runId };
  }
  const claim = await asked(() => stub.takeOver({ runId, hookId }, owner, state === 'gone'));
  return claim.kind === 'claimed' ? { taken: true } : { taken: false, holder: claim.owner.runId };
}
