import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import { createId } from '@stayingupwind/core/util';
import { type StagedDeployment, stageDeployment } from '@stayingupwind/deploy/deploy';
import { recoveryScriptCspSource } from '@stayingupwind/host/splice';
import { bundleObjectKey } from '@stayingupwind/host/storage';

import type { AgentClient } from './agent-client.ts';
import { carriedOver } from './kept-bundle.ts';
import { appRuntimeOf, type ProjectNames } from './names.ts';
import { remoteTarget, uploadBuildBlobs } from './target.ts';

/**
 * A build staged on the account (`stageDeployment`), through the agent: its blobs in the bucket,
 * its shells and artifacts where the edge reads them, its scope of the runtime cache seeded — and
 * the bundle itself kept beside them, under the deployment's id, for the next deployment to stage
 * against and for a rollback to know what it rolls back to.
 *
 * The deployment live before this one is staged against (`previous`): its static files stay
 * served beside this one's, for the pages of it still open in a browser. Those that cannot be — its
 * kept bundle one this version cannot read, or a file gone from the bucket — are left out, and said
 * (`carriedOver`): what the live deployment left behind is nothing this build could change, and
 * would stop every deploy after it as well.
 */

export interface StageInput {
  readonly agent: AgentClient;
  readonly bundleDir: string;
  readonly bundle: DeploymentBundle;
  /** The bundle as the build wrote it, which the deployment's fingerprint is the digest of. */
  readonly json: string;
  readonly names: ProjectNames;
  /** Whose the deployment is: the account's id. */
  readonly owner: string;
  readonly originHost: string;
  /** The deployment live before this one, if one is. */
  readonly previous: string | undefined;
  readonly now?: (() => number) | undefined;
}

/** Stage the build, and keep its bundle beside what was staged. */
export async function stageBuild(input: StageInput): Promise<StagedDeployment> {
  const { agent, bundleDir, bundle, names } = input;
  const { project } = names;
  await uploadBuildBlobs(agent, bundleDir, bundle);
  const target = remoteTarget(agent, bundleDir);
  // Asked once this build's own blobs are up: a file both builds have is there by then.
  const previous = await carriedOver(
    agent,
    target,
    names,
    input.previous === bundle.deploymentId ? undefined : input.previous,
  );
  const staged = await stageDeployment(target, {
    bundle,
    json: input.json,
    ...(previous !== undefined && { previous }),
    projectId: project,
    runId: createId('run'),
    originHost: input.originHost,
    environment: 'production',
    owner: input.owner,
    app: appRuntimeOf(project, bundle),
    recoverySource: await recoveryScriptCspSource(),
    now: input.now ?? Date.now,
  });
  await target.bucket.put(bundleObjectKey(project, bundle.deploymentId), input.json, {
    contentType: 'application/json',
  });
  return staged;
}
