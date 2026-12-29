import type { EnvEntry } from '../client.ts';
import type { RelayClient } from './client.ts';

/** The adapters a run on a Cloudflare account compares, by the name each goes by here. */
export const ADAPTERS = ['upwind', 'opennext', 'vinext'] as const;
export type AdapterName = (typeof ADAPTERS)[number];

export const ADAPTER_ENV = 'ADAPTER_TEST_ADAPTER';

/** A deployment and its deletion. Each extra Worker needs an upload, subdomain
 * checks and deletion. The two 32-Function apps in run 52438031565 took 356 requests. */
const UPWIND_BASE = 70;
const PER_EXTRA_FUNCTION = 4;
// The plan runs without installed packages. Match MAX_APP_FUNCTIONS in core and
// the other Workers in functionScripts in the CLI.
const MAX_APP_FUNCTIONS = 32;
const AUXILIARY = ['middleware', 'goProxy', 'workflow'] as const;
export const OTHER_ADAPTER_REQUESTS = 30;

export function upwindRequests(
  functions: Partial<Record<(typeof AUXILIARY)[number], unknown>> & {
    readonly split?: Readonly<Record<string, unknown>> | undefined;
  },
): number {
  const extra = Object.keys(functions.split ?? {}).length;
  const auxiliary = AUXILIARY.filter((role) => functions[role] !== undefined).length;
  return UPWIND_BASE + PER_EXTRA_FUNCTION * (extra + auxiliary);
}

export function largestUpwindRequests(forcedSplit: boolean): number {
  const extra = forcedSplit ? MAX_APP_FUNCTIONS - 1 : 0;
  return UPWIND_BASE + PER_EXTRA_FUNCTION * (extra + AUXILIARY.length);
}

export function adapterName(env: NodeJS.ProcessEnv = process.env): AdapterName {
  const value = env[ADAPTER_ENV];
  const name = ADAPTERS.find((known) => known === value);
  if (name === undefined) {
    throw new Error(`${ADAPTER_ENV} must be one of ${ADAPTERS.join(', ')}`);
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

export interface BuildOptions {
  readonly deadline: number | undefined;
  /**
   * Whether images are transformed, by the binding to Cloudflare Images each adapter's own setup
   * gives a project: on this machine, where the local runtime stands in for it. Never on an account.
   */
  readonly images: boolean;
}

export interface Adapter {
  /** Install and build the application; nothing for upwind, whose build the hook has done. */
  readonly build?: (appDir: string, options: BuildOptions) => Promise<Built>;
  /** Ask the relay for room once the build is known, before the first API call. */
  readonly deploy: (deployment: Deployment) => Promise<Deployed>;
}

/** The static file an adapter without a readiness path of its own is asked for: named, and holding, the application's name. */
export function markerPath(name: string): string {
  return `/_next/static/${name}.txt`;
}
