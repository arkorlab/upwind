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

/** A Node.js server runs each request to its end: it has no per-invocation CPU limit to be given. */
export function refuseCpuLimit(config: Pick<ProjectConfig, 'cpuMs' | 'file'>): void {
  if (config.cpuMs === undefined) return;
  throw new Error(
    `@stayingupwind/adapter: ${config.file ?? 'the project configuration'} functions.cpuMs sets a Cloudflare CPU limit, which a native Node deployment has none of`,
  );
}
