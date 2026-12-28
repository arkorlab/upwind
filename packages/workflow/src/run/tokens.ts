import type { TokenClaim, WorkflowEnv } from '../env.ts';
import { requireFreshLeave } from '../grants.ts';
import type { TokenOwner } from '../protocol.ts';
import { runStub, tokenStub } from '../stubs.ts';
import type { RunTables } from './tables.ts';

/** A hook that is about to be made, and the token it asks for. */
interface Claimant extends TokenOwner {
  readonly token: string;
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
 * Take a new hook's token, unless another hook holds it: the run of that one is the answer then. A
 * holder is asked whether it still does, since a run gives its tokens back only after its hook is
 * gone.
 */
async function claimToken(
  env: WorkflowEnv,
  tables: RunTables,
  { hookId, runId, token }: Claimant,
): Promise<string | undefined> {
  const stub = tokenStub(env, token);
  const first = await asked(() => stub.claim({ runId, hookId }));
  if (first.kind === 'claimed') {
    return undefined;
  }
  const { owner } = first;
  const state =
    owner.runId === runId
      ? tables.hookState(owner.hookId, token, Date.now())
      : await runStub(env, owner.runId).hookState(owner.hookId, token);
  if (state === 'held') {
    return owner.runId;
  }
  const claim = await asked(() => stub.takeOver({ runId, hookId }, owner, state === 'gone'));
  return claim.kind === 'claimed' ? undefined : claim.owner.runId;
}

/**
 * Take a new hook's token and have `write` make the hook, told whose the token is where another holds
 * it. A token that was taken goes back where the hook is not made after all: not one the hook has all
 * the same, where this is a write that went through before and whose answer was lost.
 */
export async function withToken<T>(
  env: WorkflowEnv,
  tables: RunTables,
  claimant: Claimant,
  write: (holder: string | undefined) => T,
): Promise<T> {
  const holder = await claimToken(env, tables, claimant);
  try {
    return write(holder);
  } catch (error) {
    const { hookId, runId, token } = claimant;
    if (holder === undefined && tables.hookState(hookId, token, Date.now()) !== 'held') {
      await tokenStub(env, token).release({ runId, hookId });
    }
    throw error;
  }
}
