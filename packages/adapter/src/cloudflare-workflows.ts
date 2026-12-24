import path from 'node:path';

import {
  type CloudflareWorkflowDeclaration,
  type DeploymentBundle,
  type WorkerFunctionSpec,
  type SourceMapRef,
  cloudflareWorkflowDeclarationsSchema,
  CLOUDFLARE_WORKFLOW_BUNDLE_VERSION,
  CLOUDFLARE_WORKFLOW_SPLIT_BUNDLE_VERSION,
  CLOUDFLARE_WORKFLOW_EXPORT,
} from '@stayingupwind/core/bundle';
import { UPWIND_CLOUDFLARE_WORKFLOWS_ENV } from '@stayingupwind/core/paas';

import { BlobStore } from './blobs.ts';
import type { FunctionDependencies } from './dependencies.ts';
import {
  type BundleOptions,
  type BundledDurableObject,
  buildWorkerClassFunctions,
  bundleWorkerClass,
  type WorkerClassKind,
} from './durable-objects.ts';
import type { SourceMapsOption } from './source-maps.ts';

export type BundledCloudflareWorkflow = Omit<BundledDurableObject, 'declaration'> & {
  readonly declaration: CloudflareWorkflowDeclaration;
};

const CLOUDFLARE_WORKFLOW_KIND: WorkerClassKind = {
  description: 'Cloudflare Workflow',
  exportName: CLOUDFLARE_WORKFLOW_EXPORT,
  label: 'cloudflare-workflow',
};

/** Framework-independent class bundling. No application router or cache runtime is included. */
export async function bundleCloudflareWorkflows(
  projectDir: string,
  declarations: readonly CloudflareWorkflowDeclaration[],
  options: BundleOptions = {},
): Promise<BundledCloudflareWorkflow[]> {
  const checked = cloudflareWorkflowDeclarationsSchema.parse(declarations);
  return Promise.all(
    checked.map((declaration) =>
      bundleWorkerClass(projectDir, declaration, options, CLOUDFLARE_WORKFLOW_KIND),
    ),
  );
}

/** Build content-addressed native Workflow modules and private debugging artifacts. */
export async function buildCloudflareWorkflowFunctions(input: {
  readonly projectDir: string;
  readonly outDir: string;
  readonly blobs?: BlobStore;
  readonly declarations: readonly CloudflareWorkflowDeclaration[];
  readonly sourceMaps?: SourceMapsOption;
  readonly distDir?: string;
  readonly hostModules?: readonly string[] | undefined;
}): Promise<{
  functions: Readonly<Record<string, WorkerFunctionSpec>>;
  sourceMaps: SourceMapRef[];
  dependencies: Readonly<Record<string, FunctionDependencies>>;
  declarations: CloudflareWorkflowDeclaration[];
}> {
  const declarations = cloudflareWorkflowDeclarationsSchema.parse(input.declarations);
  const blobs = input.blobs ?? new BlobStore(input.outDir);
  if (input.blobs === undefined) await blobs.init();
  const built = await buildWorkerClassFunctions(
    { ...input, blobs },
    await bundleCloudflareWorkflows(input.projectDir, declarations, input),
    {
      label: CLOUDFLARE_WORKFLOW_KIND.label,
      moduleName: 'cloudflare-workflow.mjs',
    },
  );
  return { ...built, declarations };
}

/** Hosts pass their sealed registrations explicitly; local builds use downloaded registrations. */
export function cloudflareWorkflowDeclarations(
  passed: readonly CloudflareWorkflowDeclaration[] | undefined,
): CloudflareWorkflowDeclaration[] {
  const raw = process.env[UPWIND_CLOUDFLARE_WORKFLOWS_ENV];
  try {
    return cloudflareWorkflowDeclarationsSchema.parse(
      passed ?? (raw === undefined || raw === '' ? [] : (JSON.parse(raw) as unknown)),
    );
  } catch (error) {
    throw new Error('@stayingupwind/adapter: invalid Cloudflare Workflow declarations', {
      cause: error,
    });
  }
}

export async function cloudflareWorkflowParts(input: {
  readonly projectDir: string;
  readonly outDir: string;
  readonly blobs: BlobStore;
  readonly declarations: readonly CloudflareWorkflowDeclaration[] | undefined;
  readonly split: boolean;
  readonly sourceMaps?: SourceMapsOption;
  readonly distDir?: string;
  readonly hostModules?: readonly string[] | undefined;
}): Promise<{
  bundle: Partial<Pick<DeploymentBundle, 'v' | 'cloudflareWorkflows'>>;
  functions: Partial<Pick<DeploymentBundle['functions'], 'cloudflareWorkflows'>>;
  sourceMaps: SourceMapRef[];
  dependencies: Readonly<Record<string, FunctionDependencies>>;
}> {
  const declarations = cloudflareWorkflowDeclarations(input.declarations);
  if (declarations.length === 0)
    return { bundle: {}, functions: {}, sourceMaps: [], dependencies: {} };
  const built = await buildCloudflareWorkflowFunctions({
    ...input,
    declarations,
    distDir: input.distDir ?? path.join(input.projectDir, '.next'),
  });
  return {
    bundle: {
      v: input.split
        ? CLOUDFLARE_WORKFLOW_SPLIT_BUNDLE_VERSION
        : CLOUDFLARE_WORKFLOW_BUNDLE_VERSION,
      cloudflareWorkflows: declarations,
    },
    functions: { cloudflareWorkflows: built.functions },
    sourceMaps: built.sourceMaps,
    dependencies: built.dependencies,
  };
}
