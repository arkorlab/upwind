import { deriveEntry, KEY_SCHEMA_VERSION } from '@stayingupwind/core/cache';
import type { SeedEntriesResult, SeedEntryInput, SeedScopeInput } from '@stayingupwind/host/cache';

import { DEFAULT_CACHE_VARS } from '../env.ts';
import type { Logger } from '../logger.ts';
import type { MutationPipeline } from '../scope/mutation-pipeline.ts';
import {
  applySeedScope,
  logSeedRefusals,
  needsSeedVerification,
  planSeedEntries,
} from '../scope/seed.ts';
import { isRefusal, refuse } from '../scope/state.ts';
import type { CacheFiles } from './files.ts';
import type { NativeCacheWorkerOptions } from './protocol.ts';
import { readSeedArtifact, validateSeedArtifact } from './seed-artifact.ts';

const SEED_BATCH_SIZE = 200;
const MAXIMUM_ARTIFACT_BYTES = DEFAULT_CACHE_VARS.MAX_ARTIFACT_BYTES;

/** What a start seeds the cache with, and what it seeds it through. */
interface NativeSeeding {
  readonly options: NativeCacheWorkerOptions;
  readonly sql: SqlStorage;
  readonly files: CacheFiles;
  readonly pipeline: MutationPipeline;
  readonly log: Logger;
  readonly settle: () => Promise<void>;
}

/** Why the cache may not hold an output of the entry's, or nothing where it may hold each. */
function outputRefusal(entry: SeedEntryInput): string | undefined {
  const large = entry.generation.outputs
    .flatMap((output) => output.artifacts)
    .find((artifact) => artifact.byteLength > MAXIMUM_ARTIFACT_BYTES);
  return large === undefined
    ? undefined
    : `the build left an output of ${large.byteLength} bytes; the cache holds one of ${MAXIMUM_ARTIFACT_BYTES} at the most`;
}

async function copyBuildArtifacts(
  entries: readonly SeedEntryInput[],
  blobsDirectory: string,
  files: CacheFiles,
): Promise<void> {
  for (const entry of entries) {
    for (const output of entry.generation.outputs) {
      for (const artifact of output.artifacts) {
        validateSeedArtifact(artifact, MAXIMUM_ARTIFACT_BYTES);
        if (await files.blobs.exists(artifact.storageRef)) continue;
        const bytes = await readSeedArtifact(blobsDirectory, artifact, MAXIMUM_ARTIFACT_BYTES);
        await files.blobs.write(artifact.storageRef, bytes, artifact.contentType);
      }
    }
  }
}

/**
 * Seed is idempotent; the shared planner skips entries that this deployment already owns.
 *
 * An entry the cache may not hold — more tags than an entry carries, an output too large — is said in
 * the log and left out, and its id answered, for the page to be rendered when it is asked for
 * (`CacheHost.leftOut`): thrown for, one page kept the whole server from starting. A build whose
 * files are not the ones it recorded still stops it.
 */
export async function seedNativeCache({
  options,
  sql,
  files,
  pipeline,
  log,
  settle,
}: NativeSeeding): Promise<readonly string[]> {
  const scope: SeedScopeInput['scope'] = {
    scopeId: options.scopeId,
    organizationId: 'native',
    projectId: 'native',
    environmentId: 'production',
    deploymentId: options.deploymentId ?? options.scopeId,
    keySchemaVersion: KEY_SCHEMA_VERSION,
    buildId: options.buildId,
  };
  const outcome = await pipeline.run(Date.now(), (tx) => () => applySeedScope(tx, { scope }), {
    seed: { kind: 'conflict', reason: 'the scope is retired' },
    atOnce: true,
  });
  if (outcome.kind === 'conflict') throw new Error(`native cache: ${outcome.reason}`);
  const seed = options.seed;
  if (seed === undefined) return [];
  const refused: SeedEntriesResult['refused'] = [];
  const entries = seed.entries.filter((entry) => {
    const reason = outputRefusal(entry);
    if (reason !== undefined) refused.push({ descriptor: entry.descriptor, reason });
    return reason === undefined;
  });
  await copyBuildArtifacts(entries, seed.blobsDirectory, files);
  for (let offset = 0; offset < entries.length; offset += SEED_BATCH_SIZE) {
    const result = await pipeline.run(
      Date.now(),
      (tx) => {
        return planSeedEntries(tx, {
          scopeId: scope.scopeId,
          batchIndex: offset / SEED_BATCH_SIZE,
          entries: entries.slice(offset, offset + SEED_BATCH_SIZE),
        });
      },
      { empty: refuse('not_found', 'the native cache is not seeded') },
    );
    if (isRefusal(result)) throw new Error(`native cache ${result.code}: ${result.message}`);
    if (needsSeedVerification(result) || 'jobId' in result)
      throw new Error('native cache could not verify its build seed');
    refused.push(...result.refused);
  }
  logSeedRefusals(log, refused);
  await settle();
  const leftOut = refused.map(({ descriptor }) => deriveEntry(options.scopeId, descriptor));
  return [...(await Promise.all(leftOut)).map(({ entryId }) => entryId), ...unpublished(sql)];
}

/**
 * The entries nothing is published of. One an earlier start left out is among them once it has been
 * asked for: the attempt to regenerate it recorded it, and the planner skips it as it does any other
 * that is recorded.
 */
function unpublished(sql: SqlStorage): string[] {
  const rows = sql
    .exec<{ entry_id: string }>('SELECT entry_id FROM entries WHERE current_generation_id IS NULL')
    .toArray();
  return rows.map((row) => row.entry_id);
}
