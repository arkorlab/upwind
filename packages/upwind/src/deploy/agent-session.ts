import { randomBytes } from 'node:crypto';

import { WORKFLOW_PROJECT_BINDING, WORKFLOW_PROJECT_CLASS } from '@stayingupwind/workflow/protocol';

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
  deleteScript,
  getVersion,
  listDeployments,
  putScript,
  putSecret,
  type ScriptSubdomain,
} from './cloudflare/workers.ts';
import type { ProjectNames } from './names.ts';
import type { WorkerScript } from './shipped.ts';
import type { ProjectStores } from './stores.ts';
import {
  COMPATIBILITY_DATE,
  deploymentAfterUpload,
  ensureWorker,
  holdReach,
  type ListedWait,
  OWN_TAG,
  shippedForm,
} from './uploads.ts';
import {
  AGENT_LIVE,
  AGENT_RETIRES,
  AGENT_SEEDS,
  DESTROY_MODE,
  IDS_PER_BINDING,
  partBindingName,
} from './workers/protocol.ts';

/**
 * The deploy agent, for one run: uploaded with a key of the run's own and the deployments the run
 * works on, waited on until it takes that key on `workers.dev`, and given a key nobody holds when
 * the run is over — or deleted, where the run gave it the project's files to delete.
 *
 * Uploaded every run, the key with it, rather than given a new key alone: one upload is the code,
 * the key and what the key is good for at once, so a run never reaches an agent of another version
 * with its key, nor one that names the deployments of another run. The key also rejects a
 * superseded client that does not honor the project's separate account lock: a second run uploads
 * its own, and the first one's calls are refused from then on (`agent-client.ts`).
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
/** How much of a tag is the upload's own: enough that no other upload carries it. */
const TAG_BYTES = 8;
/** What Cloudflare says made a version, or a deployment, that a key set alone made. */
const SECRET_CHANGE = 'secret';
const SECOND_MS = 1000;

export type AgentMode = 'deploy' | typeof DESTROY_MODE;

export interface AgentSession {
  readonly client: AgentClient;
  /**
   * Give the agent a key nobody holds, where it still takes this run's, or delete one that may
   * delete: warned of, never thrown.
   */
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
  /** The deployments the run may stage (`AGENT_SEEDS`). */
  readonly seeds: readonly string[];
  /** The deployments whose scope of the runtime cache the run may retire (`AGENT_RETIRES`). */
  readonly retires: readonly string[];
  /** The deployment a run confirms, live before it began (`AGENT_LIVE`). */
  readonly live?: string | undefined;
  readonly existing: ReadonlySet<string>;
  /** Whether the cache is there to bind; a project being destroyed may have lost it already. */
  readonly withCache: boolean;
  /** Whether the World of the project's workflows is there to bind, as for a project that has some. */
  readonly withWorld: boolean;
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

/** Deployments named to the agent, in as many bindings as they take: none where there are none. */
function namedIn(name: string, deployments: readonly string[]): WorkerBinding[] {
  const bindings: WorkerBinding[] = [];
  for (let start = 0; start < deployments.length; start += IDS_PER_BINDING) {
    bindings.push({
      type: 'plain_text',
      name: partBindingName(name, bindings.length),
      text: deployments.slice(start, start + IDS_PER_BINDING).join(','),
    });
  }
  return bindings;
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
    ...(input.withWorld
      ? [
          {
            type: 'durable_object_namespace',
            name: WORKFLOW_PROJECT_BINDING,
            class_name: WORKFLOW_PROJECT_CLASS,
            script_name: input.names.workflow,
          } as const,
        ]
      : []),
    { type: 'plain_text', name: 'AGENT_MODE', text: input.mode },
    ...namedIn(AGENT_SEEDS, input.seeds),
    ...namedIn(AGENT_RETIRES, input.retires),
    ...namedIn(AGENT_LIVE, input.live === undefined ? [] : [input.live]),
    { type: 'secret_text', name: 'AGENT_KEY', text: key },
  ];
}

/**
 * `read`, made one at a time and at most once a poll: the calls a place the upload has not reached
 * refuses together, or while a read is still being answered — one Cloudflare asked to wait, say —
 * share one read of the account. A read that failed is made again for the next.
 */
export function oncePerPoll<T>(read: () => Promise<T>, now: () => number): () => Promise<T> {
  let last: { readonly at: number; readonly answer: Promise<T> } | undefined;
  let pending = false;
  /** `read`, where even a throw at once is a rejection: answered after `last` holds it. */
  const started = async (): Promise<T> => read();
  const ask = async (): Promise<T> => {
    try {
      return await started();
    } catch (error) {
      // A read that failed is not the answer to the next refusal. No other read started meanwhile.
      last = undefined;
      throw error;
    } finally {
      pending = false;
    }
  };
  return () => {
    if (last === undefined || (!pending && now() - last.at >= KEY_POLL_MS)) {
      pending = true;
      last = { at: now(), answer: ask() };
    }
    return last.answer;
  };
}

/**
 * The agent's live deployment, where it gives all of the traffic to the upload `tag` names: the
 * deployment the run's upload made. Nothing where it does not — an upload by a client or an operator
 * that does not honor the project lock came between — and then the key it takes is not the run's
 * to take away.
 */
async function deploymentOf(
  scope: AccountScope,
  name: string,
  tag: string,
  wait: ListedWait,
): Promise<string | undefined> {
  const live = await deploymentAfterUpload(scope, name, wait);
  const [only, ...more] = live?.versions ?? [];
  if (
    live === undefined ||
    only === undefined ||
    more.length > 0 ||
    live.annotations?.['workers/triggered_by'] === SECRET_CHANGE
  ) {
    return undefined;
  }
  // A deployment's versions are fixed when it is made: this one is the upload's, or never will be.
  // A key set alone is a version of its own, whatever tag it may carry over from the one before.
  const version = await getVersion(scope, name, only.version_id);
  return version.annotations?.['workers/tag'] === tag &&
    version.annotations['workers/triggered_by'] !== SECRET_CHANGE
    ? live.id
    : undefined;
}

/** Upload the agent with a key of this run's, and wait until it is answered with that key. */
export async function openAgent(input: AgentInput): Promise<AgentSession> {
  const { scope, names } = input;
  const key = freshKey();
  // What tells this upload apart from any other on the account, where its key cannot be read.
  const tag = `${OWN_TAG}agent:${randomBytes(TAG_BYTES).toString('base64url')}`;
  await ensureWorker(scope, names.agent, AGENT_REACH, input.existing);
  await putScript(
    scope,
    names.agent,
    shippedForm(input.script.script, {
      compatibility_date: COMPATIBILITY_DATE,
      bindings: bindingsOf(input, key),
      annotations: { 'workers/tag': tag, 'workers/message': `upwind deploy (${input.mode})` },
    }),
  );
  await holdReach(scope, names.agent, AGENT_REACH);
  const made = await deploymentOf(scope, names.agent, tag, input);
  const sleep = input.sleep ?? waitFor;
  const now = input.now ?? Date.now;
  let closed = false;
  /** Whether the agent's live deployment is still the one the upload made, and its key the run's. */
  const current = async (): Promise<boolean> => {
    if (closed || made === undefined) {
      return false;
    }
    const [live] = (await listDeployments(scope, names.agent)) ?? [];
    return live?.id === made;
  };
  const recent = oncePerPoll(current, now);
  const replaced = async (): Promise<boolean> => closed || !(await recent());
  const options = {
    url: new URL(`https://${names.agent}.${input.subdomain}.workers.dev/`),
    key,
    fetch: input.fetch,
    sleep,
    now,
  };
  // Until the agent has taken the key somewhere, waiting is what the loop below is for.
  const probe = agentClient({ ...options, waits: false });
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
        // One that may delete is not left on the account, whatever key it takes: the destroy it was
        // uploaded for deletes it next.
        await (input.mode === DESTROY_MODE
          ? deleteScript(scope, names.agent, { force: true, revokes: true })
          : putSecret(
              scope,
              names.agent,
              { name: 'AGENT_KEY', text: freshKey() },
              { revokes: true },
            ));
        closed = true;
        return;
      }
      console.warn(
        `upwind: ${names.agent} does not take this run's key: its deployment is no longer the one this run's upload made, so the newer key it takes was left as it is`,
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const next = input.mode === DESTROY_MODE ? 'destroy' : 'deploy or rollback';
      console.warn(
        `upwind: warning: ${names.agent} may still take this run's key, until the next ${next} replaces it: ${detail}`,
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
