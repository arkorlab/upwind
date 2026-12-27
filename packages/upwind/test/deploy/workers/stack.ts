import {
  convertV4MiniflareOptions,
  Log,
  LogLevel,
  Miniflare,
  type V4WorkerOptions,
  type V4WorkerOptionsShape,
} from 'miniflare';

import { type AgentClient, agentClient } from '../../../src/deploy/agent-client.ts';
import { shippedWorkers, type WorkerRole, type WorkerScript } from '../../../src/deploy/shipped.ts';
import { COMPATIBILITY_DATE } from '../../../src/deploy/uploads.ts';

/**
 * The Workers `upwind deploy` ships, bundled as it ships them, run under Miniflare with the
 * bindings a deploy gives them on an account: what the suites here ask questions of.
 */

export const AGENT_KEY = 'k'.repeat(48);
export const CACHE_TOKEN_KEY = 't'.repeat(64);

/** Bundled once for every suite in a run: bundling is the slow part. */
const bundled: { scripts?: Promise<Record<WorkerRole, WorkerScript>> } = {};

export function workers(): Promise<Record<WorkerRole, WorkerScript>> {
  bundled.scripts ??= shippedWorkers();
  return bundled.scripts;
}

class QuietLog extends Log {
  constructor() {
    super(LogLevel.NONE);
  }
}

/**
 * On a request to the stack's agent: the text bindings it is asked with, as JSON, in place of the
 * mode and the deployments the stack bound. An account's agent has those of its latest upload, and
 * the stack runs the one agent for every upload.
 */
export const AGENT_BINDINGS_HEADER = 'x-test-agent-bindings';

/** The shipped agent, asked with the bindings a request brings. */
const AGENT_ENTRY = `
import agent from './agent.mjs';

export default {
  fetch: (request, env, ctx) => {
    const brought = request.headers.get('${AGENT_BINDINGS_HEADER}');
    return agent.fetch(request, brought === null ? env : { ...env, ...JSON.parse(brought) }, ctx);
  },
};
`;

function worker(
  name: string,
  script: string,
  rest: V4WorkerOptionsShape,
  modules: Readonly<Record<string, string>> = {},
): V4WorkerOptions {
  return {
    ...rest,
    name,
    modulesRoot: `/${name}`,
    modules: Object.entries({ 'index.mjs': script, ...modules }).map(([file, contents]) => {
      return {
        type: 'ESModule',
        path: `/${name}/${file}`,
        contents,
      };
    }),
    compatibilityDate: COMPATIBILITY_DATE,
    compatibilityFlags: ['nodejs_compat'],
    unsafeDirectSockets: [{ host: '127.0.0.1', proxy: false }],
  };
}

export interface RunningStack {
  readonly mf: Miniflare;
  url(name: string): Promise<URL>;
  dispose(): Promise<void>;
}

/** The stack's agent as a run asks it whose upload bound these: the deployments it named, say. */
export async function agentOf(
  stack: RunningStack,
  bindings: Readonly<Record<string, string>>,
): Promise<AgentClient> {
  return agentClient({
    url: await stack.url('agent'),
    key: AGENT_KEY,
    fetch: (input, init) => {
      const request = new Request(input, init);
      request.headers.set(AGENT_BINDINGS_HEADER, JSON.stringify(bindings));
      return fetch(request);
    },
  });
}

/**
 * The agent (twice: one in the mode it deploys in, one destroying), the cache authority it seeds
 * through, and the edge, over one namespace and one bucket, as an account holds them.
 */
export async function runStack(
  options: {
    readonly pointer?: string;
    readonly versionId?: string;
    readonly agentKey?: string;
    /** More text bindings of the edge's, as a deploy gives its version them. */
    readonly edgeText?: Readonly<Record<string, string>>;
    /** `false` for an edge bound to no store: a request that reads one of them is answered `500`. */
    readonly edgeStores?: false;
  } = {},
): Promise<RunningStack> {
  const scripts = await workers();
  const stores = {
    kvNamespaces: { EDGE_STATE: 'edge-state' },
    r2Buckets: { ARTIFACTS: 'artifacts' },
  };
  const agent = (name: string, mode: string): V4WorkerOptions => {
    const bound = {
      ...stores,
      bindings: {
        ...(options.agentKey !== '' && { AGENT_KEY: options.agentKey ?? AGENT_KEY }),
        AGENT_MODE: mode,
      },
      serviceBindings: { CACHE_CONTROL: { name: 'cache', entrypoint: 'CacheControl' } },
    };
    return worker(name, AGENT_ENTRY, bound, { 'agent.mjs': scripts.agent.script });
  };
  const cache = worker('cache', scripts.cache.script, {
    bindings: { CACHE_TOKEN_KEY },
    kvNamespaces: { CACHE_STATE: 'cache-state' },
    r2Buckets: stores.r2Buckets,
    // eslint-disable-next-line unicorn/no-keyword-prefix -- Miniflare's name for the option
    durableObjects: { CACHE_SCOPE: { className: 'CacheScope', useSQLite: true } },
  });
  const edge = worker('edge', scripts.edge.script, {
    ...(options.edgeStores !== false && {
      kvNamespaces: { EDGE_STATE: 'edge-state', CACHE_STATE: 'cache-state' },
      r2Buckets: stores.r2Buckets,
    }),
    bindings: {
      ...(options.pointer !== undefined && { POINTER: options.pointer }),
      ...options.edgeText,
      // What Cloudflare's version metadata binding holds, which Miniflare does not bind.
      CF_VERSION_METADATA: { id: options.versionId ?? 'version-1', tag: '', timestamp: '' },
    },
  });
  const deploying = agent('agent', 'deploy');
  const destroying = agent('agent-destroying', 'destroy');
  const mf = new Miniflare({
    ...convertV4MiniflareOptions({ workers: [deploying, destroying, cache, edge] }),
    log: new QuietLog(),
  });
  await mf.ready;
  return {
    mf,
    url: async (name) => new URL((await mf.unsafeGetDirectURL(name)).href),
    dispose: () => mf.dispose(),
  };
}
