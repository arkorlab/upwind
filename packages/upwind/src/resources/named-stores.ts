import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { UPWIND_CONFIG_FILES } from '../config-files.ts';
import type { AdapterConfig } from '../deploy/config.ts';
import { isStorageKind, STORE_TYPES } from '../deploy/store-kinds.ts';
import type { KeptStores, NamedStore } from './local-bindings.ts';

/**
 * The stores a project names for its deployments, for the local runtime to bind under those names.
 *
 * `deploy.storage` and the stores of `deploy.bindings` are what a deployment's Functions are bound
 * to, and an application reads one by its name: `kv('SESSIONS')`. `upwind dev` and `upwind build`
 * bound three of their own under fixed names whatever the project named, so that read answered
 * `undefined` there and the store itself once deployed and in `upwind preview`.
 *
 * Read as a deploy and a preview read them, through the project's own adapter. Nothing of that is
 * loaded for a project with no configuration file, which is most of them: a build's render worker
 * and a development server have no other use for it at this point.
 */

type Deploy = NonNullable<AdapterConfig['deploy']>;

/**
 * The stores a `deploy` section names: all of `storage`, and of `bindings` the three kinds a local
 * runtime has a store for. A Hyperdrive configuration or another Worker has no stand-in here, as it
 * has none in a preview.
 */
export function storesNamedIn(deploy: Pick<Deploy, 'bindings' | 'storage'>): NamedStore[] {
  const own = Object.entries(deploy.storage ?? {});
  const account = Object.entries(deploy.bindings ?? {}).map(
    ([name, { type }]): [string, string] => [name, type],
  );
  return [...own, ...account].flatMap(([name, kind]) =>
    isStorageKind(kind) ? [{ name, type: STORE_TYPES[kind] }] : [],
  );
}

type ReadConfig = (projectDir: string) => Promise<AdapterConfig>;

async function projectReader(projectDir: string): Promise<ReadConfig> {
  // On demand, as the file's presence is: this module is loaded by every run that has storage, and
  // the reader brings the deploy's own modules with it.
  const { adapterReader } = await import('../deploy/config.ts');
  return adapterReader(projectDir);
}

/**
 * The stores this project names, or none where it has no configuration or it cannot be read.
 *
 * A configuration that cannot be read is said and not thrown: the application is still served, with
 * the stores every project has, and `upwind deploy --dry-run` is where a `deploy` section is judged.
 */
export async function namedStores(
  projectDir: string,
  reader: (projectDir: string) => Promise<ReadConfig> = projectReader,
): Promise<NamedStore[]> {
  const file = UPWIND_CONFIG_FILES.find((name) => existsSync(path.join(projectDir, name)));
  if (file === undefined) {
    return [];
  }
  try {
    const read = await reader(projectDir);
    const { deploy } = await read(projectDir);
    return deploy === undefined ? [] : storesNamedIn(deploy);
  } catch (error) {
    console.warn(
      `upwind: ${file} could not be read, so this run binds the default stores and none under a name the file gives: ${error instanceof Error ? error.message : String(error)}`,
    );
    return [];
  }
}

/**
 * The stores a run can bind: each name once, and none that something else of the project has.
 *
 * A deploy refuses either. Here both are said and the store left out, so that one name does not
 * cost a development server all of its storage.
 */
export function bindableStores(
  named: readonly NamedStore[],
  taken: readonly string[],
): NamedStore[] {
  const seen = new Set(taken);
  return named.filter(({ name }) => {
    if (!seen.has(name)) {
      seen.add(name);
      return true;
    }
    console.warn(
      `upwind: the store ${name} is not bound in this run, because the name is taken: by another store, or by a Durable Object, a Workflow or an AI binding of the project`,
    );
    return false;
  });
}

/** Beside the data it is about, in the directory one run holds at a time (`claimStorage`). */
const KEPT_FILE = 'kept-stores.json';

/**
 * Which store of each kind an earlier run gave the data its default held, or nothing where no run
 * wrote it down. A file that is not what `rememberStores` writes is read as none: the rule then
 * decides, as it does on a first run.
 */
export function rememberedStores(persistDir: string): KeptStores {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path.join(persistDir, KEPT_FILE), 'utf8'));
  } catch {
    return {};
  }
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  const kept: KeptStores = {};
  for (const type of Object.values(STORE_TYPES)) {
    const name: unknown = Reflect.get(value, type);
    if (typeof name === 'string') kept[type] = name;
  }
  return kept;
}

/**
 * Writes down which stores hold the defaults' data, where that is not what was read.
 *
 * Said and not thrown where it cannot be written: this run binds the same stores either way, and
 * only a store added above another, later, would find the other's data.
 */
export function rememberStores(persistDir: string, kept: KeptStores, before: KeptStores): void {
  if (Object.values(STORE_TYPES).every((type) => kept[type] === before[type])) {
    return;
  }
  try {
    mkdirSync(persistDir, { recursive: true });
    writeFileSync(path.join(persistDir, KEPT_FILE), `${JSON.stringify(kept, undefined, 2)}\n`);
  } catch (error) {
    console.warn(
      `upwind: ${path.join(persistDir, KEPT_FILE)} could not be written, so the next run chooses again which named store holds the local data: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
