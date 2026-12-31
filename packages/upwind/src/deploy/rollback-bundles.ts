import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import { DeployRefusalError } from '@stayingupwind/deploy/deploy';

import { functionScriptName, type ProjectNames, workflowScriptName } from './names.ts';

/** A kept build refused where the command cannot bind its route gates. */
export function refuseUnboundGates(bundle: DeploymentBundle): void {
  if (bundle.gates !== undefined) {
    throw new DeployRefusalError(
      'the kept build declares route gates, which `upwind rollback` does not bind yet; deploy it with a host that binds those gates',
      { code: 'bundle_invalid' },
    );
  }
}

/** A conditional Go Proxy's private guest is kept off the public routing pointer. */
export function refuseMissingGoProxy(
  bundle: DeploymentBundle,
  project: string,
  scripts: readonly string[],
): void {
  if (bundle.functions.goProxy === undefined) return;
  const guest = functionScriptName(project, bundle.deploymentId, 'go-proxy');
  if (!scripts.includes(guest)) {
    throw new DeployRefusalError(`the Go Proxy guest ${guest} is no longer on the account`, {
      code: 'bundle_invalid',
    });
  }
}

/**
 * A build with workflows refused where what runs them is gone, none of which a pointer names: its
 * pages would answer, and every run they started would wait for a Worker that is not there.
 */
export function refuseMissingWorkflow(
  bundle: DeploymentBundle,
  names: ProjectNames,
  scripts: readonly string[],
): void {
  if (bundle.functions.workflow === undefined) return;
  const runOn = [workflowScriptName(names.project, bundle.deploymentId), names.workflow];
  const missing = runOn.filter((name) => !scripts.includes(name));
  if (missing.length > 0) {
    throw new DeployRefusalError(
      `its workflows run on ${missing.join(' and ')}, no longer on the account`,
      { code: 'bundle_invalid' },
    );
  }
}
