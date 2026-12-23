import type { EnvEntry } from '../client.ts';
import type { RelayClient } from './client.ts';

/** The adapters a run on a Cloudflare account compares, by the name each goes by here. */
export type AdapterName = 'upwind' | 'opennext' | 'vinext';

export const ADAPTER_ENV = 'ADAPTER_TEST_ADAPTER';
const NAMES: readonly AdapterName[] = ['upwind', 'opennext', 'vinext'];

export function adapterName(env: NodeJS.ProcessEnv = process.env): AdapterName {
  const value = env[ADAPTER_ENV];
  const name = NAMES.find((known) => known === value);
  if (name === undefined) {
    throw new Error(`${ADAPTER_ENV} must be one of ${NAMES.join(', ')}`);
  }
  return name;
}

/** One application, as an adapter deploys it. */
export interface Deployment {
  readonly appDir: string;
  /** What everything of it on the account is called after, and the hostname it is served on. */
  readonly name: string;
  readonly host: string;
  /** The application's own variables, and the suite's. */
  readonly env: readonly EnvEntry[];
  readonly relay: RelayClient;
  readonly deadline: number | undefined;
}

/** How an application says it is this one that answers: a path no page of it is rendered for. */
export interface Readiness {
  readonly path: string;
  readonly holds: string;
}

export interface Deployed {
  /** The Worker the hostname goes to. */
  readonly script: string;
  readonly ready: Readiness;
}

/** What a build is known by, as the suite's harness reads it from the logs. */
export interface Built {
  readonly buildId: string;
}

export interface Adapter {
  /** About how many requests a deployment and its deletion make of Cloudflare's API. */
  readonly cost: number;
  /** Install and build the application; nothing for upwind, whose build the hook has done. */
  readonly build?: (appDir: string, deadline: number | undefined) => Promise<Built>;
  readonly deploy: (deployment: Deployment) => Promise<Deployed>;
}

/** The static file an adapter without a readiness path of its own is asked for: named, and holding, the application's name. */
export function markerPath(name: string): string {
  return `/_next/static/${name}.txt`;
}
