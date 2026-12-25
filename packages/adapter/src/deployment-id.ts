import { DEPLOYMENT_ID_PREFIX } from '@stayingupwind/core/bundle';
import { createId, isId } from '@stayingupwind/core/util';

import type { BuildConfig } from './build-config.ts';

/**
 * The id Next.js writes into a build: into its pages, its asset URLs and the code of both sides,
 * where a client that is answered under another loads the whole page anew. A project names one with
 * `deploymentId` in next.config, and a host with this variable, which Next.js takes over the
 * config's — and which it sets itself, to whichever of the two it took, once the config is read.
 */
const VARIABLE = 'NEXT_DEPLOYMENT_ID';

/** What Next.js takes for a `deploymentId`. It refuses another itself, by the setting's name. */
const TAKEN_BY_NEXT = /^[\w-]+$/u;

function configured(): string | undefined {
  const id = process.env[VARIABLE];
  return id === '' ? undefined : id;
}

function generatedId(): string {
  const generated = createId(DEPLOYMENT_ID_PREFIX);
  console.warn(
    `@stayingupwind/adapter: NEXT_DEPLOYMENT_ID is not set; using ${generated}. Assets will not carry a deployment id.`,
  );
  return generated;
}

/**
 * Give a build for Cloudflare an id of its own, in place of one the project names.
 *
 * A deployment there is known by its id, with its Functions and its cache kept under it, so no two
 * may share one, as two builds share a `deploymentId` that is written down. A host names each
 * deployment through the variable; this is for a build that no host names. The variable is set as
 * well as the config, so that every later read of the config, a worker's too, takes the same id.
 */
export function replaceDeploymentId(config: BuildConfig): void {
  const named: unknown = config.deploymentId;
  if (typeof named !== 'string' || !TAKEN_BY_NEXT.test(named)) return;
  if (isId(DEPLOYMENT_ID_PREFIX, named) || configured() !== undefined) return;
  const id = createId(DEPLOYMENT_ID_PREFIX);
  console.warn(
    `@stayingupwind/adapter: \`deploymentId\` in next.config is ${named}, but each deployment on Cloudflare has an id of its own; using ${id}.`,
  );
  config.deploymentId = id;
  process.env[VARIABLE] = id;
}

/** The id of a build for Cloudflare, which a host names by the variable for one that it deploys. */
export function deploymentId(): string {
  const id = configured();
  if (id !== undefined && !isId(DEPLOYMENT_ID_PREFIX, id)) {
    throw new Error(
      `@stayingupwind/adapter: NEXT_DEPLOYMENT_ID must be a deployment id (dpl_…), got ${id}`,
    );
  }
  return id ?? generatedId();
}

/**
 * The ids of a build for Node.js. `application` is what Next.js wrote into the build, whatever the
 * project or its host named it: a server of the project's own answers under it, as `next start`
 * does, and what stands in front of the server may tell deployments apart by it. `build` is new
 * with every build, and is what the server keeps its cache under: under a name that stays the same,
 * a new build would answer with the pages of the one before.
 */
export function nativeDeploymentIds(): { readonly application: string; readonly build: string } {
  const application = configured();
  if (application !== undefined) return { application, build: createId(DEPLOYMENT_ID_PREFIX) };
  const id = generatedId();
  return { application: id, build: id };
}
