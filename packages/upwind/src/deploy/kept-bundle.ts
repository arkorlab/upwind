import { type DeploymentBundle, deploymentBundleSchema } from '@stayingupwind/core/bundle';
import { DeployRefusalError } from '@stayingupwind/deploy/deploy';
import { bundleObjectKey } from '@stayingupwind/host/storage';

import type { AgentClient } from './agent-client.ts';
import type { ProjectNames } from './names.ts';
import { blobsMissing, type RemoteTarget } from './target.ts';

/**
 * A deployment's bundle as the bucket keeps it: what a rollback publishes the deployment again
 * from, and what names the files the live deployment's pages still ask for (`carriedOver`). The
 * version of upwind that deployed it kept it, in the format it writes, which an older one run
 * after it — another machine's, or CI's — may not read.
 */

/** A deployment's bundle as the bucket keeps it, and the bytes it was kept as. */
export interface KeptBundle {
  readonly bundle: DeploymentBundle;
  readonly json: string;
}

/** Why a kept bundle is not read, and which: the object it is, and the version it says it is of. */
function unreadable(why: string, file: string, cause: unknown): DeployRefusalError {
  return new DeployRefusalError(`${why}: ${file}`, { code: 'bundle_invalid', cause });
}

/** The version a kept bundle says it is of, where it says one. */
function versionSaid(value: unknown): string {
  const version: unknown =
    typeof value === 'object' && value !== null ? Reflect.get(value, 'v') : undefined;
  return typeof version === 'number' ? `, of version ${String(version)},` : '';
}

/**
 * A deployment's bundle as the bucket keeps it; nothing where it keeps none. One this version
 * cannot read — not JSON, or no bundle by the schema — is refused (`bundle_invalid`): like any
 * refusal of publishing a deployment again, the deployment's own.
 */
export async function bundleIn(
  target: RemoteTarget,
  names: ProjectNames,
  deploymentId: string,
): Promise<KeptBundle | undefined> {
  const key = bundleObjectKey(names.project, deploymentId);
  const bytes = await target.bucket.get(key);
  if (bytes === undefined) {
    return undefined;
  }
  const file = `${names.artifactsBucket}/${key}`;
  const json = new TextDecoder().decode(bytes);
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (error) {
    throw unreadable('its kept bundle is not JSON', file, error);
  }
  const parsed = deploymentBundleSchema.safeParse(value);
  if (!parsed.success) {
    throw unreadable(
      `its kept bundle${versionSaid(value)} is not one this version of upwind reads`,
      file,
      parsed.error,
    );
  }
  return { bundle: parsed.data, json };
}

function warn(text: string): void {
  console.warn(`upwind: warning: ${text}`);
}

/**
 * The live deployment's bundle, whose files the deployment made live after it serves beside its
 * own (`previous`); nothing, with a warning, where they cannot be carried over — no bundle of it
 * kept, or one this version cannot read. A file of it the bucket no longer holds, which publishing
 * would refuse, is left out of it, with a warning, and the rest carried over: the scripts its pages
 * still open ask for are no less served for one lost beside them. Each file is asked about, none
 * read.
 */
export async function carriedOver(
  agent: AgentClient,
  target: RemoteTarget,
  names: ProjectNames,
  live: string | undefined,
): Promise<DeploymentBundle | undefined> {
  if (live === undefined) {
    return undefined;
  }
  const notCarried = (why: string): undefined => {
    warn(
      `the files of ${live}, the live deployment, are not carried over (${why}); its pages still open may lose them`,
    );
  };
  let kept: KeptBundle | undefined;
  try {
    kept = await bundleIn(target, names, live);
  } catch (error) {
    if (error instanceof DeployRefusalError) {
      notCarried(error.message);
      return;
    }
    throw error;
  }
  if (kept === undefined) {
    notCarried(`${names.artifactsBucket} keeps no bundle of it`);
    return;
  }
  const lost = new Set(
    await blobsMissing(
      agent,
      kept.bundle.staticFiles.map((file) => file.blob),
    ),
  );
  const gone = kept.bundle.staticFiles.filter((file) => lost.has(file.blob.sha256));
  const [first] = gone;
  if (first === undefined) {
    return kept.bundle;
  }
  const more = gone.length > 1 ? ` and ${String(gone.length - 1)} more` : '';
  warn(
    `${names.artifactsBucket} no longer holds ${String(gone.length)} of the files of ${live}, the live deployment (blob ${first.blob.sha256}${more}): the rest are carried over, and its pages still open may lose those`,
  );
  return {
    ...kept.bundle,
    staticFiles: kept.bundle.staticFiles.filter((file) => !lost.has(file.blob.sha256)),
  };
}
