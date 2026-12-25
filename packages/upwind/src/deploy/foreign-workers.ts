import { unlessMissing } from './cloudflare/client.ts';
import {
  type AccountScope,
  lastDeployed,
  listAllVersions,
  listVersions,
  type WorkerVersion,
} from './cloudflare/workers.ts';
import { deploymentOfTag } from './edge-version.ts';
import type { ProjectNames } from './names.ts';
import { OWN_TAG } from './uploads.ts';

/**
 * Which Workers under the project's names are not the project's: ones a person made, or another
 * tool, that a deploy would upload its own over, and a destroy delete with their secrets and their
 * Durable Objects.
 *
 * The owner mark says whose the bucket and the stores are (`account.ts`), and nothing of a Worker:
 * a `destroy` that leaves the application's storage leaves the mark with it, and by the next command
 * the names it freed may be anyone's. So a Worker is asked itself. Every upload of a deploy's leaves
 * a tag on the version it makes — the deployment's id on the edge's and on a Function's, `OWN_TAG`
 * and what it was uploaded as on every other's — and a Worker none of whose versions has one is
 * somebody else's.
 *
 * Any version Cloudflare lists will do, not the newest alone: a secret set, or a setting changed by
 * hand, is a version of its own that carries no tag. A Worker is refused only once every one of them
 * has been read, past the hundred a deployment can choose among, which so many changes would fill.
 * The agent went without a tag before 0.7.0, and is known by what those uploads say in their message.
 *
 * A Worker nothing was ever uploaded to is taken up. A run makes each Worker before its first upload
 * (`ensureWorker`), so one that stopped in between leaves it so, and there is nothing in it to lose.
 */

/** What an agent uploaded by upwind 0.5.0 or 0.6.0 says, which has no tag. */
const UNTAGGED_AGENT = new Set(['upwind deploy (deploy)', 'upwind deploy (destroy)']);
/** How many Workers are asked about at once. */
const CONCURRENCY = 4;

function uploadedByDeploy(version: WorkerVersion): boolean {
  const tag = version.annotations?.['workers/tag'];
  return (
    tag?.startsWith(OWN_TAG) === true ||
    deploymentOfTag(tag) !== undefined ||
    UNTAGGED_AGENT.has(version.annotations?.['workers/message'] ?? '')
  );
}

async function madeByDeploy(scope: AccountScope, name: string): Promise<boolean> {
  const versions = (await unlessMissing(listVersions(scope, name))) ?? [];
  if (versions.length === 0) {
    return (await lastDeployed(scope, name)) === undefined;
  }
  return (
    versions.some((version) => uploadedByDeploy(version)) ||
    (await listAllVersions(scope, name)).some((version) => uploadedByDeploy(version))
  );
}

/** Those of these Workers, each of them on the account, that no deploy made. */
export async function foreignWorkers(
  scope: AccountScope,
  workers: readonly string[],
): Promise<readonly string[]> {
  const queue = [...workers];
  const foreign = new Set<string>();
  const next = async (): Promise<void> => {
    for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
      if (!(await madeByDeploy(scope, name))) {
        foreign.add(name);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, workers.length) }, next));
  return workers.filter((name) => foreign.has(name));
}

/** Why a run stops at a Worker that is not the project's, whichever command it is. */
export function workerRefusal(names: ProjectNames, worker: string): string {
  return `the Worker ${worker} is already on the account, and was not made by upwind deploy for ${names.project}: none of its versions is tagged as a deploy tags one; give it another name or delete it, or choose another deploy.name`;
}
