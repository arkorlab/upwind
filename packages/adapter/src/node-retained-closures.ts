import type { OutputChunk } from 'rolldown';

import { AuditError, packageOf } from './dependencies.ts';
import { isNodeProofCompilerModule } from './node-bundle-closure.ts';
import { dynamicNodeClosureRefusal } from './node-closure-proof.ts';
import type { NodeJwtCompilerProof } from './node-jwt-compiler-proof.ts';
import type { NodeManifestProof } from './node-manifest-proof.ts';
import type { NodeNextCacheWriteProof } from './node-next-cache-write-proof.ts';
import type { NodeNextErrorInspectProof } from './node-next-error-inspect-proof.ts';
import {
  nodeNextRequireHookInspection,
  type NodeNextRequireHookProof,
} from './node-next-require-hook-proof.ts';
import { retainedFileIdentity } from './node-proof-diagnostics.ts';
import type { NodeWsLoaderProof } from './node-ws-loader-proof.ts';

function refuse(projectDir: string, file: string, refusal: string): never {
  const identity = retainedFileIdentity(projectDir, file);
  throw new AuditError(
    `Original Node graph has ${refusal} in ${identity}; refusing native publication`,
  );
}

/**
 * The project's packages by themselves, held first to the rule that `assertRetainedClosures` holds
 * the whole graph to last: one that compiles code, as `better-sqlite3` does, is refused whatever
 * the proofs between the two say, and they take minutes. What they exempt is Next.js's own.
 */
export function assertPackageClosures(projectDir: string, chunk: OutputChunk): void {
  for (const [file, module] of Object.entries(chunk.modules)) {
    const owner = packageOf(file);
    if (owner === undefined || owner === 'next' || module.code === null) continue;
    const refusal = dynamicNodeClosureRefusal(file, module.code);
    if (refusal !== undefined) refuse(projectDir, file, refusal);
  }
}

export function assertRetainedClosures(
  projectDir: string,
  chunk: OutputChunk,
  manifests: NodeManifestProof,
  closure: {
    readonly modules: ReadonlySet<string>;
    readonly jwt: NodeJwtCompilerProof | undefined;
    readonly ws: NodeWsLoaderProof | undefined;
    readonly nextRequireHook: NodeNextRequireHookProof | undefined;
    readonly nextCacheWrite: NodeNextCacheWriteProof | undefined;
    readonly nextErrorInspect: NodeNextErrorInspectProof | undefined;
  },
): void {
  const modules = Object.entries(chunk.modules);
  for (const [file, module] of modules) {
    if (module.code === null || isNodeProofCompilerModule(file) || closure.modules.has(file))
      continue;
    const inspection =
      nodeNextRequireHookInspection(closure.nextRequireHook, file, module.code) ??
      manifests.inspectionCode(file, module.code);
    const refusal = dynamicNodeClosureRefusal(file, inspection, closure.jwt, {
      ws: closure.ws,
      nextRequireHook: closure.nextRequireHook,
      nextCacheWrite: closure.nextCacheWrite,
      nextErrorInspect: closure.nextErrorInspect,
    });
    if (refusal !== undefined) refuse(projectDir, file, refusal);
  }
}
