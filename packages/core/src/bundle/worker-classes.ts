import { GO_PROXY_BINDING } from '../paas/go-proxy.ts';
import { PYTHON_BINDING } from '../paas/python.ts';
import {
  CLOUDFLARE_WORKFLOW_BUNDLE_VERSION,
  CLOUDFLARE_WORKFLOW_SPLIT_BUNDLE_VERSION,
} from './cloudflare-workflows.ts';
import { durableObjectBundleIssue } from './durable-objects.ts';
import { isGoProxyBundleVersion } from './go-proxy-version.ts';
import type { DeploymentBundle } from './schema.ts';

/** Definitions must match their independently packaged executable Functions and version gate. */
export function workerClassIssues(bundle: DeploymentBundle): string[] {
  const objects = new Set((bundle.durableObjects ?? []).map((entry) => entry.name));
  const conflicts = (bundle.cloudflareWorkflows ?? []).filter((entry) => objects.has(entry.name));
  const issues = [
    ...durableObjectIssues(bundle),
    ...cloudflareWorkflowIssues(bundle),
    ...conflicts.map(
      (entry) =>
        `Cloudflare Workflow binding ${entry.name} conflicts with a Durable Object binding`,
    ),
  ];
  if (
    bundle.middleware?.runtime === 'go' &&
    (objects.has(GO_PROXY_BINDING) ||
      (bundle.cloudflareWorkflows ?? []).some(({ name }) => name === GO_PROXY_BINDING))
  ) {
    issues.push(`Go Proxy requires the reserved binding ${GO_PROXY_BINDING}`);
  }
  if (
    bundle.functions.python !== undefined &&
    (objects.has(PYTHON_BINDING) ||
      (bundle.cloudflareWorkflows ?? []).some(({ name }) => name === PYTHON_BINDING))
  ) {
    issues.push(`Python Functions require the reserved binding ${PYTHON_BINDING}`);
  }
  return issues;
}

function durableObjectIssues(bundle: DeploymentBundle): string[] {
  const workflowVersion =
    bundle.v === CLOUDFLARE_WORKFLOW_BUNDLE_VERSION ||
    bundle.v === CLOUDFLARE_WORKFLOW_SPLIT_BUNDLE_VERSION;
  const message = durableObjectBundleIssue(
    bundle,
    workflowVersion || isGoProxyBundleVersion(bundle.v),
  );
  return message === undefined ? [] : [message];
}

function cloudflareWorkflowIssues(bundle: DeploymentBundle): string[] {
  const workflows = bundle.cloudflareWorkflows ?? [];
  const workflowFunctions = Object.keys(bundle.functions.cloudflareWorkflows ?? {});
  const workflowVersion =
    bundle.v === CLOUDFLARE_WORKFLOW_BUNDLE_VERSION ||
    bundle.v === CLOUDFLARE_WORKFLOW_SPLIT_BUNDLE_VERSION;
  const carriesWorkflows =
    workflowVersion || (isGoProxyBundleVersion(bundle.v) && workflows.length > 0);
  if (
    (workflowVersion && workflows.length === 0) ||
    workflows.length !== workflowFunctions.length ||
    workflows.some(
      (entry) => !Object.hasOwn(bundle.functions.cloudflareWorkflows ?? {}, entry.name),
    ) ||
    (!carriesWorkflows &&
      (bundle.cloudflareWorkflows !== undefined ||
        bundle.functions.cloudflareWorkflows !== undefined))
  ) {
    return [
      'Cloudflare Workflow declarations and Functions must match, at a Cloudflare Workflow or Go Proxy bundle version',
    ];
  }
  return [];
}
