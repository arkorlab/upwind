import { randomBytes } from 'node:crypto';

import {
  type AgentClient,
  agentClient,
  agentTakesKey,
  KEY_POLL_MS,
  KEY_WAIT_MS,
} from './agent-client.ts';
import type { WorkerBinding } from './cloudflare/form.ts';
import {
  type AccountScope,
  listDeployments,
  putScript,
  putSecret,
  type ScriptSubdomain,
} from './cloudflare/workers.ts';
import type { ProjectNames } from './names.ts';
import type { WorkerScript } from './shipped.ts';
import type { ProjectStores } from './stores.ts';
import { COMPATIBILITY_DATE, ensureWorker, holdReach, shippedForm } from './uploads.ts';
import { type DESTROY_MODE } from './workers/protocol.ts';

/**
 * The deploy agent, for one run: uploaded with a key of the run's own, waited on until it takes
 * that key on `workers.dev`, and given a key nobody holds when the run is over.
 *
 * Uploaded every run, the key with it, rather than given a new key alone: one upload is the code
 * and the key at once, so a run never reaches an agent of another version with its key. The key
 * also rejects a superseded client that does not honor the project's separate account lock: a
 * second run uploads its own, and the first one's calls are refused from then on (`agent-client.ts`).
 *
 * So the key a run takes away at its end is only ever its own: one the agent no longer takes was
 * replaced by a newer run, whose key a write now would take away from under it. Which one the agent
 * takes is the account's to say, not any one place's that answers on `workers.dev`: a new version
 * reaches them over a few seconds, not all at once, so one still running the version before the
 * run's upload refuses the run's key after another has taken it. The key is the run's for as long
 * as the agent's deployment is the one its upload made, and a newer run's upload, or a key set
 * alone, is a new deployment.
 */

/** The agent is reached on `workers.dev`, and on no version's preview URL. */
const AGENT_REACH: ScriptSubdomain = { enabled: true, previews_enabled: false };
const KEY_BYTES = 32;
const SECOND_MS = 1000;

export type AgentMode = 'deploy' | typeof DESTROY_MODE;

export interface AgentSession {
  readonly client: AgentClient;
  /** Give the agent a key nobody holds, where it still takes this run's: warned of, never thrown. */
  close(): Promise<void>;
}

export interface AgentInput {
  readonly scope: AccountScope;
  readonly names: ProjectNames;
  /** The bucket, and the edge's namespace — which a project being destroyed may not have. */
  readonly stores: Pick<ProjectStores, 'bucket'> & { readonly edgeState: string | undefined };
  readonly script: WorkerScript;
  readonly subdomain: string;
  readonly mode: AgentMode;
  readonly existing: ReadonlySet<string>;
  /** Whether the cache is there to bind; a project being destroyed may have lost it already. */
  readonly withCache: boolean;
  readonly fetch?: typeof fetch | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly now?: (() => number) | undefined;
}

function freshKey(): string {
  return randomBytes(KEY_BYTES).toString('base64url');
}

function waitFor(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function bindingsOf(input: AgentInput, key: string): WorkerBinding[] {
  const { edgeState } = input.stores;
  return [
    ...(edgeState === undefined
      ? []
      : [{ type: 'kv_namespace', name: 'EDGE_STATE', namespace_id: edgeState } as const]),
    { type: 'r2_bucket', name: 'ARTIFACTS', bucket_name: input.stores.bucket },
    ...(input.withCache
      ? [
          {
            type: 'service',
            name: 'CACHE_CONTROL',
            service: input.names.cache,
            entrypoint: 'CacheControl',
          } as const,
        ]
      : []),
    { type: 'plain_text', name: 'AGENT_MODE', text: input.mode },
    { type: 'secret_text', name: 'AGENT_KEY', text: key },
  ];
}

/**
 * `read`, made at most once a poll: the calls a place the upload has not reached refuses together
 * are answered by one read of the account. A read that failed is made again for the next.
 */
function oncePerPoll<T>(read: () => Promise<T>, now: () => number): () => Promise<T> {
  let last: { readonly at: number; readonly answer: Promise<T> } | undefined;
  const ask = async (at: number): Promise<T> => {
    try {
      return await read();
    } catch (error) {
      // A read that failed is not the answer to the next refusal.
      if (last?.at === at) {
        last = undefined;
      }
      throw error;
    }
  };
  return () => {
    if (last === undefined || now() - last.at >= KEY_POLL_MS) {
      const at = now();
      last = { at, answer: ask(at) };
    }
    return last.answer;
  };
}

/** Upload the agent with a key of this run's, and wait until it is answered with that key. */
export async function openAgent(input: AgentInput): Promise<AgentSession> {
  const { scope, names } = input;
  const key = freshKey();
  await ensureWorker(scope, names.agent, AGENT_REACH, input.existing);
  await putScript(
    scope,
    names.agent,
    shippedForm(input.script.script, {
      compatibility_date: COMPATIBILITY_DATE,
      bindings: bindingsOf(input, key),
      annotations: { 'workers/message': `upwind deploy (${input.mode})` },
    }),
  );
  await holdReach(scope, names.agent, AGENT_REACH);
  // The deployment the upload made, read before the agent is asked anything: under the project
  // lock, no other cooperating command has uploaded the agent since.
  const [made] = (await listDeployments(scope, names.agent)) ?? [];
  const sleep = input.sleep ?? waitFor;
  const now = input.now ?? Date.now;
  let closed = false;
  /** Whether the agent's live deployment is still the one the upload made, and its key the run's. */
  const current = async (): Promise<boolean> => {
    if (closed || made === undefined) {
      return false;
    }
    const [live] = (await listDeployments(scope, names.agent)) ?? [];
    return live?.id === made.id;
  };
  const recent = oncePerPoll(current, now);
  const replaced = async (): Promise<boolean> => closed || !(await recent());
  const options = {
    url: new URL(`https://${names.agent}.${input.subdomain}.workers.dev/`),
    key,
    fetch: input.fetch,
    sleep,
  };
  // Until the agent has taken the key somewhere, a refusal is what the wait below is for.
  const probe = agentClient(options);
  const client = agentClient({ ...options, replaced });
  // A failure to is warned of, and leaves what the command exits with as the run made it: the
  // edge's traffic is where the run left it either way, and the key the agent may still take was
  // kept nowhere — the next deploy or rollback replaces it (Sentry).
  const close = async (): Promise<void> => {
    try {
      // Read afresh, not as a refusal last read it. The project lock excludes another cooperating
      // command between this read and the write. An older client or an operator can still replace
      // the key without honoring that lock.
      if (await current()) {
        await putSecret(scope, names.agent, { name: 'AGENT_KEY', text: freshKey() });
        closed = true;
        return;
      }
      console.warn(
        `upwind: ${names.agent} does not take this run's key: its deployment is no longer the one this run's upload made, so the newer key it takes was left as it is`,
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.warn(
        `upwind: warning: ${names.agent} may still take this run's key, until the next deploy or rollback replaces it: ${detail}`,
      );
    }
  };
  const until = now() + KEY_WAIT_MS;
  // A new Worker takes a moment to be routed on `workers.dev`, and a new key to reach every place
  // the old one is cached.
  while (!(await agentTakesKey(probe))) {
    if (now() >= until) {
      await close();
      throw new Error(
        `${names.agent} did not answer with this run's key on workers.dev within ${String(KEY_WAIT_MS / SECOND_MS)} s`,
      );
    }
    await sleep(KEY_POLL_MS);
  }
  return { client, close };
}
