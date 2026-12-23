import type { DeploymentBundle, FunctionLimits } from '@stayingupwind/core/bundle';

import type { ProjectConfig } from './project-config.ts';

/** The CPU time each invocation of the app Functions may use, where the project named one. */
export function limitsOf(config: ProjectConfig): { readonly limits?: FunctionLimits } {
  return config.cpuMs === undefined ? {} : { limits: { cpuMs: config.cpuMs } };
}

/** The CPU limit the host is to give the app Functions, said once the bundle is written. */
export function reportCpuLimit(
  bundle: Pick<DeploymentBundle, 'limits'>,
  file = 'the project configuration',
): void {
  if (bundle.limits === undefined) return;
  console.log(
    `@stayingupwind/adapter: ${file} functions.cpuMs: each invocation of the app Functions may use up to ${String(bundle.limits.cpuMs)} ms of CPU time`,
  );
}
