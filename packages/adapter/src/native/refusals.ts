import { cloudflareWorkflowDeclarations } from '../cloudflare-workflows.ts';
import { durableObjectDeclarations } from '../durable-objects.ts';
import { declaredGates } from '../gates.ts';
import type { AdapterOptions } from '../index.ts';
import type { readProjectConfig } from '../project-config.ts';

/** Refuse what the adapter was given, or its environment names, that only a Cloudflare host provides. */
export function assertNativeOptions(options: AdapterOptions): void {
  if (
    durableObjectDeclarations(options.durableObjects).length > 0 ||
    cloudflareWorkflowDeclarations(options.cloudflareWorkflows).length > 0
  ) {
    throw new Error(
      '@stayingupwind/adapter: native Node deployments do not provide Cloudflare Durable Objects, Containers, or Workflows',
    );
  }
  if (
    (options.instrumentationModules?.length ?? 0) > 0 ||
    (options.edgeInstrumentationModules?.length ?? 0) > 0 ||
    options.workflowWorldModule !== undefined
  ) {
    throw new Error(
      '@stayingupwind/adapter: native Node deployments do not support host instrumentation or a host Workflow World; project instrumentation remains supported',
    );
  }
  if (
    options.unshippedOutputs === 'prefetch-segments' ||
    options.unshippedPrerenderBodies !== undefined
  ) {
    throw new Error(
      '@stayingupwind/adapter: native Node deployments carry every prerender output; unshipped outputs are not supported',
    );
  }
}

/** Refuse what the project configures that only a Cloudflare host provides. */
export function assertNativeProject({
  crons,
  deploy,
}: Awaited<ReturnType<typeof readProjectConfig>>): void {
  if (
    crons.length > 0 ||
    declaredGates() !== undefined ||
    Object.keys(deploy?.storage ?? {}).length > 0 ||
    deploy?.cspNonce !== undefined
  ) {
    throw new Error(
      '@stayingupwind/adapter: native Node deployments do not provide host cron jobs, route gates, Cloudflare storage bindings, or edge CSP nonces',
    );
  }
  const bindings = Object.keys(deploy?.bindings ?? {});
  if (bindings.length > 0) {
    throw new Error(
      `@stayingupwind/adapter: native Node deployments do not provide the Cloudflare resources named in deploy.bindings (${bindings.join(', ')})`,
    );
  }
}
