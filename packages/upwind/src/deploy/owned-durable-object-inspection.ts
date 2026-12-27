import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { DeploymentBundle } from '@stayingupwind/core/bundle';
import { parseSync } from 'rolldown/utils';

import { planOwnedDurableObjects } from './owned-durable-object-plan.ts';

type OwnedFunction = NonNullable<DeploymentBundle['functions']['durableObjects']>[string];

async function entryExports(
  bundleDir: string,
  binding: string,
  spec: OwnedFunction,
): Promise<ReadonlySet<string>> {
  const entries = spec.modules.filter((module) => module.name === spec.mainModule);
  const [entry] = entries;
  if (entries.length !== 1 || entry?.type !== 'esm') {
    throw new Error(`Durable Object binding "${binding}" needs one ESM entry module.`);
  }
  let bytes: Buffer;
  try {
    bytes = await readFile(path.join(bundleDir, 'blobs', entry.blob.sha256));
  } catch {
    throw new Error(`Durable Object binding "${binding}" is missing its entry blob; rebuild it.`);
  }
  if (
    bytes.byteLength !== entry.blob.byteLength ||
    createHash('sha256').update(bytes).digest('hex') !== entry.blob.sha256
  ) {
    throw new Error(
      `Durable Object binding "${binding}" has a stale or corrupt entry blob; rebuild it.`,
    );
  }
  const result = parseSync('entry.mjs', bytes.toString('utf8'), { sourceType: 'module' });
  if (result.errors.length > 0) {
    throw new Error(`Durable Object binding "${binding}" has an invalid ESM entry; rebuild it.`);
  }
  const names = new Set<string>();
  for (const { entries: staticEntries } of result.module.staticExports) {
    for (const exported of staticEntries) {
      if (
        !exported.isType &&
        exported.moduleRequest === null &&
        exported.exportName.name !== null
      ) {
        names.add(exported.exportName.name);
      }
    }
  }
  return names;
}

/** Read the verified emitted entry without importing the application's code or following re-exports. */
export async function inspectOwnedDurableObjects(input: {
  readonly bundleDir: string;
  readonly bundle: DeploymentBundle;
  readonly project: string;
  readonly reservedBindings: ReadonlySet<string>;
}): Promise<ReturnType<typeof planOwnedDurableObjects>> {
  const exportsByBinding = new Map<string, ReadonlySet<string>>();
  const problems: string[] = [];
  const functions = input.bundle.functions.durableObjects;
  if (functions !== undefined) {
    const bindings = Object.entries(functions);
    for (const [binding, spec] of bindings) {
      try {
        exportsByBinding.set(binding, await entryExports(input.bundleDir, binding, spec));
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error));
      }
    }
  }
  if (problems.length > 0) {
    return { status: 'invalid', problems: problems.toSorted((a, b) => a.localeCompare(b)) };
  }
  return planOwnedDurableObjects({
    project: input.project,
    declarations: input.bundle.durableObjects ?? [],
    exportsByBinding,
    reservedBindings: input.reservedBindings,
  });
}
