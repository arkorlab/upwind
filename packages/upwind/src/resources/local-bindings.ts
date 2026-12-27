import type { ResourceManifestEntry, ResourceType } from '@stayingupwind/core/paas';

/** The native persistence name stays fixed when a customer binding takes the visible name. */
export interface LocalStorageEntry extends ResourceManifestEntry {
  /** Only provisionable resources have a local runtime; private services are supplied separately. */
  readonly type: ResourceType;
  readonly storageName?: string;
}

/**
 * A store the project names for its deployments: an entry of `deploy.storage`, or a KV namespace, an
 * R2 bucket or a D1 database of `deploy.bindings` (`named-stores.ts`).
 */
export interface NamedStore {
  readonly name: string;
  readonly type: 'd1' | 'kv_namespace' | 'r2_bucket';
}

/** By kind, the name of the store that holds the data the default of that kind held. */
export type KeptStores = Partial<Record<NamedStore['type'], string>>;

const DEFAULTS: readonly (LocalStorageEntry & NamedStore)[] = [
  { name: 'UPWIND_D1', type: 'd1' },
  { name: 'UPWIND_KV', type: 'kv_namespace' },
  { name: 'UPWIND_R2', type: 'r2_bucket' },
];
const TRIAL_SECOND_D1: LocalStorageEntry = { name: 'UPWIND_D1_2', type: 'd1' };

/**
 * The store of a kind that holds the data its default held, if the project lists it: the one an
 * earlier run chose, or on a first run the one named as the default is, or else the first.
 *
 * The choice is made once, because the list changes. By the order alone, a store added above
 * `ORDERS` opened on the tables of `ORDERS`, and `ORDERS` on an empty database. Asked for before the
 * choice, a store added under the default's own name did the same, and kept those tables when the
 * project took it off the list again. And no other is chosen when the chosen store is no longer
 * listed: each has data of its own by then.
 */
function keeperOf(
  defaultName: string,
  ofKind: readonly NamedStore[],
  remembered: string | undefined,
): NamedStore | undefined {
  if (remembered !== undefined) {
    return ofKind.find(({ name }) => name === remembered);
  }
  return ofKind.find(({ name }) => name === defaultName) ?? ofKind[0];
}

/**
 * What a named store is kept as, where that is not its name: as its kind's default is, for the one
 * that holds the default's data, and apart from it, for another that has the default's name.
 */
function storageNameOf(
  { name }: NamedStore,
  defaultName: string,
  keeper: NamedStore | undefined,
): Pick<LocalStorageEntry, 'storageName'> {
  if (name === keeper?.name) {
    return { storageName: defaultName };
  }
  // No other store can be kept under it: a binding's name has no hyphen.
  return name === defaultName ? { storageName: `${defaultName}-named` } : {};
}

/**
 * Which store of each kind holds its default's data, for the next run to be told (`remembered`).
 * A kind keeps what was remembered for it while the project does not list that store, for when it
 * lists it again.
 */
export function keptStores(named: readonly NamedStore[], remembered: KeptStores = {}): KeptStores {
  const kept: KeptStores = { ...remembered };
  for (const { name, type } of DEFAULTS) {
    const keeper = keeperOf(
      name,
      named.filter((store) => store.type === type),
      remembered[type],
    );
    if (keeper !== undefined) kept[type] = keeper.name;
  }
  return kept;
}

/**
 * The stores of one kind: the ones the project names, or the default where it names none.
 *
 * Under the project's names because a deployment binds them under those, and `kv('SESSIONS')` asks
 * for one by its name: with the default alone, an application with two namespaces read `undefined`
 * in `upwind dev` and while `upwind build` rendered its pages, and worked deployed. And in place of
 * the default, not beside it: the default export reads the one store of its kind, and refuses to
 * choose where there are two.
 *
 * One of them keeps the data the default held, which is the store a project had before it named
 * any (`keeperOf`). The others are stores of their own, which begin empty.
 */
function storesOfKind(
  kept: LocalStorageEntry,
  named: readonly NamedStore[],
  occupied: Set<string>,
  remembered?: string,
): LocalStorageEntry[] {
  const ofKind = named.filter((store) => store.type === kept.type);
  if (ofKind.length === 0) {
    let { name } = kept;
    if (occupied.has(name)) name = `__upwind_default_${name}`;
    while (occupied.has(name)) name += '_';
    occupied.add(name);
    return [{ name, type: kept.type, storageName: kept.name }];
  }
  const keeper = keeperOf(kept.name, ofKind, remembered);
  return ofKind.map((store) => ({ ...store, ...storageNameOf(store, kept.name, keeper) }));
}

/** Keep native customer names and SDK defaults, with the original storage identifiers. */
function localBindings(
  customerNames: readonly string[],
  named: readonly NamedStore[],
  remembered: KeptStores,
): LocalStorageEntry[] {
  const occupied = new Set(customerNames);
  for (const { name } of named) occupied.add(name);
  const stores = DEFAULTS.flatMap((kept) =>
    storesOfKind(kept, named, occupied, remembered[kept.type]),
  );
  // The second database of a trial is one more default, unless the project has one of that name:
  // two bindings would then be the same database.
  const second =
    process.env['UPWIND_TRIAL_TWO_D1'] === '1' &&
    named.every(({ name, type }) => type !== 'd1' || name !== TRIAL_SECOND_D1.name);
  return second ? [...stores, ...storesOfKind(TRIAL_SECOND_D1, [], occupied)] : stores;
}

/** The stores a project names, and which of them earlier runs gave the data of the defaults. */
export interface ProjectStores {
  readonly named: readonly NamedStore[];
  readonly remembered?: KeptStores;
}

export function localEntries(
  customerNames: readonly string[],
  ai: readonly LocalStorageEntry[] = [],
  workflows: readonly string[] = [],
  stores?: ProjectStores,
): LocalStorageEntry[] {
  const named = stores?.named ?? [];
  const remembered = stores?.remembered ?? {};
  const occupied = new Set(customerNames);
  for (const entry of ai) occupied.add(entry.name);
  const collision = workflows.find((name) => occupied.has(name));
  if (collision !== undefined)
    throw new Error(
      `Cloudflare Workflow binding ${collision} conflicts with another local resource`,
    );
  for (const name of workflows) occupied.add(name);
  const taken = named.find(
    ({ name }, index) =>
      occupied.has(name) || named.findIndex((other) => other.name === name) !== index,
  );
  if (taken !== undefined)
    throw new Error(`the store ${taken.name} conflicts with another local resource`);
  return [
    ...localBindings([...occupied], named, remembered),
    ...ai,
    ...workflows.map((name): LocalStorageEntry => ({ name, type: 'workflow' })),
    ...customerNames.map((name): LocalStorageEntry => {
      return {
        name,
        type: 'durable_object_namespace',
      };
    }),
  ];
}
