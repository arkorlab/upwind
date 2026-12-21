import { projectNames } from '../../../src/deploy/names.ts';
import { projectLockBucket } from '../../../src/deploy/project-lock.ts';
import { OWNER_KEY } from '../../../src/deploy/workers/protocol.ts';
import { type Mark, OwnerRefusedError, type RefusalReason } from './model.ts';
import type { Connection, Fault, FaultMode, Provider } from './provider.ts';

/**
 * What the lifecycle suite runs a command through: every way one write of it can fail, every order
 * two runs' writes can land in, and after each what must still be true of the account.
 */

export const FAULT_MODES: readonly FaultMode[] = ['unsent', 'lost', 'crash-unsent', 'crash-lost'];

/** Every connection of upwind's own is named from this; anything else is somebody else's. */
const UPWIND = 'upwind';
const WORKER_PATH = /^\/workers\/(?:scripts|workers)\/([^/]+)/u;

export type Outcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: unknown; readonly refused: RefusalReason | undefined };

export async function attempt(run: () => Promise<unknown>): Promise<Outcome> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    const refused = error instanceof OwnerRefusedError ? error.reason : undefined;
    return { ok: false, error, refused };
  }
}

/** The mark as the bucket holds it: one that records no owner names none. */
export type StoredMark = Omit<Mark, 'durableObjects'> & Partial<Pick<Mark, 'durableObjects'>>;

/** The owner mark a project's bucket holds, read straight from the account. */
export function markOf(provider: Provider, project: string): StoredMark | undefined {
  const bytes = provider.buckets.get(projectNames(project).artifactsBucket)?.get(OWNER_KEY);
  if (bytes === undefined) {
    return undefined;
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as StoredMark;
}

/**
 * What a person does between runs, as the commands' own messages ask: the lock deleted once every
 * command has stopped, and a bucket a stopped deploy made and never marked deleted while empty.
 */
export function operatorClears(provider: Provider, project: string): void {
  const names = projectNames(project);
  provider.buckets.delete(projectLockBucket(names));
  if (provider.buckets.get(names.artifactsBucket)?.size === 0) {
    provider.buckets.delete(names.artifactsBucket);
  }
}

export interface AuditInput {
  /** Workers somebody else made, which nothing of upwind's may write to. */
  readonly foreign?: readonly string[];
  /** Whether a person asked for an owner to be deleted, which is the one deletion allowed. */
  readonly removalAsked?: boolean;
}

/** Writes of upwind's to a Worker somebody else made. */
function trespasses(provider: Provider, foreign: ReadonlySet<string>): string[] {
  return provider.taken.flatMap((write) => {
    const target = WORKER_PATH.exec(write.path)?.[1];
    const theirs = target !== undefined && foreign.has(target) && write.by.startsWith(UPWIND);
    return theirs
      ? [`${write.by} wrote to ${target}, which is not the project's: ${write.method}`]
      : [];
  });
}

/** Owners given a namespace more often than one of theirs was deleted, and once. */
function doubled(provider: Provider): string[] {
  const made = new Map<string, number>();
  for (const namespace of provider.provisioned) {
    if (namespace.madeBy.startsWith(UPWIND)) {
      made.set(namespace.script, (made.get(namespace.script) ?? 0) + 1);
    }
  }
  return [...made].flatMap(([script, count]) => {
    const gone = provider.removed.filter((removal) => removal.namespace.script === script).length;
    return count > gone + 1
      ? [`${script} was given ${String(count)} namespaces, and ${String(gone)} are gone`]
      : [];
  });
}

/** Namespaces upwind deleted. */
function lost(provider: Provider): string[] {
  return provider.removed
    .filter((removal) => removal.by.startsWith(UPWIND))
    .map((removal) => `${removal.by} deleted the namespace ${removal.namespace.id}`);
}

/** Records of a namespace upwind did not make for the Worker they name. */
function misrecorded(provider: Provider, project: string): string[] {
  const records = Object.entries(markOf(provider, project)?.durableObjects ?? {});
  return records.flatMap(([binding, record]) => {
    const named = provider.provisioned.find((namespace) => namespace.id === record.namespaceId);
    const own = named?.madeBy.startsWith(UPWIND) === true && named.script === record.worker;
    return own || record.namespaceId === undefined
      ? []
      : [`the mark records ${record.namespaceId} for ${binding}, which upwind never made`];
  });
}

/** Every way the account contradicts what the lifecycle promises; none where it holds. */
export function audit(provider: Provider, project: string, input: AuditInput = {}): string[] {
  return [
    ...trespasses(provider, new Set(input.foreign)),
    ...doubled(provider),
    ...(input.removalAsked === true ? [] : lost(provider)),
    ...misrecorded(provider, project),
  ];
}

export interface World {
  readonly provider: Provider;
  readonly project: string;
}

export interface Recovery {
  /** How many runs it took, the faulted ones included. */
  readonly runs: number;
  /** Each run's failure, in order; the last run had none. */
  readonly failures: readonly string[];
  /** Every violation found after any run. */
  readonly violations: readonly string[];
}

/** How many runs a command is given to succeed; one that takes more never would. */
export const MAX_RUNS = 8;

/**
 * A command run with a fault in its first run — and its second, where one is given — and then run
 * again, a person clearing what a stopped run left in between, until it succeeds.
 */
export async function recover(
  world: World,
  command: (connection: Connection) => Promise<unknown>,
  input: {
    readonly faults: readonly (Fault | undefined)[];
    readonly audit?: AuditInput;
    /** When a write the first run gave up on arrives: before the second run, or after it. */
    readonly late?: 'before-second' | 'after-second';
  },
): Promise<Recovery> {
  const failures: string[] = [];
  const violations: string[] = [];
  for (let run = 1; run <= MAX_RUNS; run += 1) {
    if (run === 2 && input.late === 'before-second') {
      await world.provider.deliverLate();
    }
    const connection = world.provider.connect(`${UPWIND}#${String(run)}`, input.faults[run - 1]);
    const outcome = await attempt(() => command(connection));
    const overtaken = run === 2 && input.late === 'after-second';
    if (overtaken) {
      await world.provider.deliverLate();
    }
    violations.push(...audit(world.provider, world.project, input.audit));
    // A run a late write landed behind is run once more, to see what that write left.
    if (!overtaken && outcome.ok) {
      return { runs: run, failures, violations };
    }
    if (!outcome.ok) {
      failures.push(outcome.error instanceof Error ? outcome.error.message : String(outcome.error));
    }
    operatorClears(world.provider, world.project);
  }
  return { runs: MAX_RUNS + 1, failures, violations };
}

/** How many writes a command makes when nothing fails. */
export async function writesOf(
  world: World,
  command: (connection: Connection) => Promise<unknown>,
): Promise<number> {
  const connection = world.provider.connect(`${UPWIND}#clean`);
  await command(connection);
  return connection.writes;
}

/** Every fault a command of that many writes can meet once. */
export function faultsOf(count: number): Fault[] {
  return Array.from({ length: count }, (_, write) => write).flatMap((write) =>
    FAULT_MODES.map((mode) => ({ write, mode })),
  );
}

function tick(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

interface Schedule {
  readonly taken: readonly number[];
  readonly options: readonly number[];
}

export interface Interleaving {
  prepare(): Promise<World>;
  /** Two processes, each given a connection of its own. */
  readonly processes: readonly [
    (connection: Connection, world: World) => Promise<unknown>,
    (connection: Connection, world: World) => Promise<unknown>,
  ];
  /** Told how each schedule ended, once both processes have. */
  after(world: World, outcomes: readonly Outcome[]): Promise<void>;
}

/** Two processes run with their writes in one order: the choices made, and how many there were. */
async function runSchedule(input: Interleaving, prefix: readonly number[]): Promise<Schedule> {
  const world = await input.prepare();
  const names = [`${UPWIND}#a`, `${UPWIND}#b`];
  const waiting = new Map<string, () => void>();
  const ended = new Set<string>();
  const begun = new Set<string>();
  // A process is stopped before its first request and before each of its writes: the reads it made
  // since it was last stopped are what it decides by, and the other's writes may land in between.
  world.provider.gate = (by, request) => {
    const first = !begun.has(by);
    begun.add(by);
    if ((!first && !request.write) || !names.includes(by)) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      waiting.set(by, resolve);
    });
  };
  const running = input.processes.map(async (run, index) => {
    const by = names[index] ?? '';
    const outcome = await attempt(() => run(world.provider.connect(by), world));
    ended.add(by);
    return outcome;
  });
  const taken: number[] = [];
  const options: number[] = [];
  for (;;) {
    while (waiting.size + ended.size < names.length) {
      await tick();
    }
    const enabled = names.filter((name) => waiting.has(name));
    if (enabled.length === 0) {
      break;
    }
    const pick = prefix[taken.length] ?? 0;
    options.push(enabled.length);
    taken.push(pick);
    const next = enabled[pick] ?? '';
    const release = waiting.get(next);
    waiting.delete(next);
    release?.();
  }
  const outcomes = await Promise.all(running);
  world.provider.gate = undefined;
  await input.after(world, outcomes);
  return { taken, options };
}

/** Run two processes in every order their writes can land in; how many orders there were. */
export async function interleavings(input: Interleaving): Promise<number> {
  let prefix: readonly number[] = [];
  for (let count = 1; ; count += 1) {
    const { taken, options } = await runSchedule(input, prefix);
    let last = taken.length - 1;
    while (last >= 0 && (taken[last] ?? 0) + 1 >= (options[last] ?? 0)) {
      last -= 1;
    }
    if (last < 0) {
      return count;
    }
    prefix = [...taken.slice(0, last), (taken[last] ?? 0) + 1];
  }
}
