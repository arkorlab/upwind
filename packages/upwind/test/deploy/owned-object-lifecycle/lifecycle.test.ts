/* eslint-disable unicorn/no-keyword-prefix -- `className` is what Cloudflare names a Durable Object's class by. */
import { DURABLE_OBJECT_EXPORT } from '@stayingupwind/core/bundle';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { projectNames } from '../../../src/deploy/names.ts';
import { OWNER_KEY } from '../../../src/deploy/workers/protocol.ts';
import {
  attempt,
  audit,
  type AuditInput,
  faultsOf,
  interleavings,
  markOf,
  MAX_RUNS,
  operatorClears,
  type Outcome,
  recover,
  type World,
  writesOf,
} from './explore.ts';
import {
  type Build,
  deploy,
  destroy,
  functionWorker,
  type OwnerRecord,
  ownerWorker,
  removeOwner,
  rollback,
  type RunOptions,
} from './model.ts';
import { type Connection, type Fault, fakeProvider } from './provider.ts';

/**
 * The lifecycle proposed for a Durable Object owner in the review of #774, run: each row of its
 * state table, every way one or two writes of a command can fail, every order two runs' writes can
 * land in, and what each weaker rule would let through.
 *
 * The lifecycle is a model (`model.ts`), over the real client, lock and owner names, on an account
 * held in memory (`provider.ts`). No deploy runs any of it.
 */

const PROJECT = 'shop';
const BINDING = 'COUNTERS';
const OWNER = ownerWorker(PROJECT, BINDING);
const EDGE = projectNames(PROJECT).edge;
const BUCKET = projectNames(PROJECT).artifactsBucket;

const stateless: Build = { id: 'b0', objects: [] };
const first: Build = { id: 'b1', objects: [{ binding: BINDING, code: 'code-1' }] };
const second: Build = { id: 'b2', objects: [{ binding: BINDING, code: 'code-2' }] };

/**
 * Where a first deploy's writes for an owner come among all it makes: after the lock, the bucket
 * and the bucket's mark, the record of the claim, the Worker, its upload, and the namespace's id.
 */
const WRITE = { intent: 3, claim: 4, upload: 5, record: 6 };

function emptyWorld(): World {
  return { provider: fakeProvider(), project: PROJECT };
}

const connections = { made: 0 };

/** A connection of upwind's own: one run of a command. */
function upwind(world: World, fault?: Fault): Connection {
  connections.made += 1;
  return world.provider.connect(`upwind#run-${String(connections.made)}`, fault);
}

/** Reach the object through the site, once; how often it has been reached. */
function reach(world: World, project = PROJECT): number {
  return world.provider.serve(projectNames(project).edge, BINDING, 'room');
}

function recordOf(world: World): OwnerRecord | undefined {
  return markOf(world.provider, world.project)?.durableObjects?.[BINDING];
}

/** As `reach`, and -1 where the site reaches no object at all. */
function reached(world: World): number {
  try {
    return reach(world);
  } catch {
    return -1;
  }
}

/** A project deployed once, its object reached three times. */
async function deployed(options: RunOptions = {}): Promise<World> {
  const world = emptyWorld();
  await deploy(upwind(world), PROJECT, first, options);
  reach(world);
  reach(world);
  reach(world);
  return world;
}

/** The writes the account took since `from`, as lines. */
function writesSince(world: World, from: number): string[] {
  return world.provider.taken.slice(from).map((write) => `${write.method} ${write.path}`);
}

/** The writes to the owner Worker the account took since `from`. */
function ownerWritesSince(world: World, from: number): string[] {
  return writesSince(world, from).filter((line) => line.includes(OWNER));
}

/** Somebody else makes a Worker of the owner's name and class, where they give it tags at all. */
function putBackOutside(world: World, tags: readonly string[] | undefined): void {
  if (tags !== undefined) {
    world.provider.outside.makeWorker(OWNER, { tags, className: DURABLE_OBJECT_EXPORT });
  }
}

/** Somebody else deletes the owner, and makes a Worker of its name and class again. */
function replaceOutside(world: World, tags: readonly string[] = []): void {
  world.provider.outside.deleteWorker(OWNER);
  putBackOutside(world, tags);
}

/** What a refused run was refused for; `ok` for one that was not refused. */
function refusalOf(outcome: Outcome): string {
  return outcome.ok ? 'ok' : (outcome.refused ?? String(outcome.error));
}

interface Scenario {
  readonly name: string;
  prepare(options: RunOptions): Promise<World>;
  command(connection: Connection, options: RunOptions, world: World): Promise<unknown>;
  /** What must be true of the account once the command has succeeded; why not, where it is not. */
  verify(world: World): string | undefined;
  readonly audit?: AuditInput;
}

function expectOne(world: World, count: number, code: string): string | undefined {
  const [namespace] = world.provider.provisioned;
  const facts = {
    provisioned: world.provider.provisioned.length,
    removed: world.provider.removed.length,
    recorded: recordOf(world)?.namespaceId === namespace?.id,
    code: world.provider.workers.get(OWNER)?.uploaded,
    reached: reached(world),
  };
  const wanted = { provisioned: 1, removed: 0, recorded: true, code, reached: count };
  return JSON.stringify(facts) === JSON.stringify(wanted) ? undefined : JSON.stringify(facts);
}

/** The accounts on which the deletion a person asked for has been done. */
const deleted = new WeakSet<World>();

const SCENARIOS = {
  firstDeploy: {
    name: 'a first deploy',
    prepare: () => Promise.resolve(emptyWorld()),
    command: (connection, options) => deploy(connection, PROJECT, first, options),
    verify: (world) => expectOne(world, 1, 'code-1'),
  },
  newCode: {
    name: 'a deploy of new class code over stored objects',
    prepare: (options) => deployed(options),
    command: (connection, options) => deploy(connection, PROJECT, second, options),
    verify: (world) => expectOne(world, 4, 'code-2'),
  },
  destroyThenDeploy: {
    name: 'a destroy, and the deploy after it',
    prepare: (options) => deployed(options),
    command: async (connection, options) => {
      await destroy(connection, PROJECT, options);
      await deploy(connection, PROJECT, second, options);
    },
    verify: (world) => expectOne(world, 4, 'code-2'),
  },
  rollback: {
    name: 'a rollback',
    prepare: async (options) => {
      const world = await deployed(options);
      await deploy(upwind(world), PROJECT, second, options);
      return world;
    },
    command: (connection, options) => rollback(connection, PROJECT, first, options),
    // The owner keeps the newest deploy's class code: a rollback uploads nothing of it.
    verify: (world) => {
      const app = world.provider.workers.get(EDGE)?.bindings[0]?.service;
      return app === functionWorker(PROJECT, first.id) ? expectOne(world, 4, 'code-2') : app;
    },
  },
  deletion: {
    name: 'a deletion asked for, and the deploy after it',
    prepare: async (options) => {
      const world = await deployed(options);
      await destroy(upwind(world), PROJECT, options);
      return world;
    },
    // Asked for once: a run after the one that deleted the owner only deploys.
    command: async (connection, options, world) => {
      if (!deleted.has(world)) {
        await removeOwner(connection, PROJECT, BINDING, options);
        deleted.add(world);
      }
      await deploy(connection, PROJECT, first, options);
    },
    audit: { removalAsked: true },
    verify: (world) => {
      const newest = world.provider.provisioned.at(-1);
      const facts = {
        provisioned: world.provider.provisioned.length,
        removed: world.provider.removed.length,
        recorded: recordOf(world)?.namespaceId === newest?.id,
        reached: reached(world),
      };
      const wanted = { provisioned: 2, removed: 1, recorded: true, reached: 1 };
      return JSON.stringify(facts) === JSON.stringify(wanted) ? undefined : JSON.stringify(facts);
    },
  },
} satisfies Record<string, Scenario>;

interface Explored {
  /** How many writes the command makes when nothing fails. */
  readonly writes: number;
  readonly cases: number;
  /** The most runs any case took to succeed. */
  readonly worst: number;
  readonly violations: readonly string[];
  /** Cases that did not end as the scenario says, each with why. */
  readonly wrong: readonly string[];
  /** Cases no number of runs finished: every run refused, and nothing lost. */
  readonly stuck: number;
}

/** One scenario under every one fault — and every pair, where asked — each recovered from. */
async function explore(
  scenario: Scenario,
  input: {
    readonly options?: RunOptions;
    readonly pairs?: boolean;
    readonly modes?: readonly Fault['mode'][];
    readonly late?: 'before-second' | 'after-second';
  } = {},
): Promise<Explored> {
  const options = input.options ?? {};
  const commandIn = (world: World) => {
    return (connection: Connection): Promise<unknown> =>
      scenario.command(connection, options, world);
  };
  const clean = await scenario.prepare(options);
  const writes = await writesOf(clean, commandIn(clean));
  const faults = faultsOf(writes).filter((fault) => input.modes?.includes(fault.mode) ?? true);
  const late = Array.from({ length: writes }, (_, write) => ({ write, mode: 'late' as const }));
  const firsts = input.late === undefined ? faults : late;
  const seconds = input.pairs === true ? [undefined, ...faults] : [undefined];
  const violations: string[] = [];
  const wrong: string[] = [];
  let cases = 0;
  let worst = 0;
  let stuck = 0;
  for (const one of firsts) {
    for (const two of seconds) {
      const world = await scenario.prepare(options);
      const result = await recover(world, commandIn(world), {
        faults: [one, two],
        ...(scenario.audit !== undefined && { audit: scenario.audit }),
        ...(input.late !== undefined && { late: input.late }),
      });
      cases += 1;
      violations.push(...result.violations);
      if (result.runs > MAX_RUNS) {
        stuck += 1;
        continue;
      }
      worst = Math.max(worst, result.runs);
      const why = scenario.verify(world);
      if (why !== undefined) {
        wrong.push(`${JSON.stringify([one, two])}: ${why} after ${result.failures.join(' | ')}`);
      }
    }
  }
  return { writes, cases, worst, violations, wrong, stuck };
}

interface Raced {
  schedules: number;
  /** Schedules in which neither, one or both of the runs succeeded. */
  readonly succeeded: [number, number, number];
  /** What the next run, alone and locked, came to: `ok`, or what it was refused for. */
  readonly next: Record<string, number>;
  readonly violations: string[];
  /** The most namespaces any schedule left the owner with. */
  namespaces: number;
  /** Schedules after which the next run succeeded and the object was not reached as it should be. */
  wrong: number;
}

/** Two runs with nothing keeping them apart, in every order of their writes, then one run alone. */
async function race(input: {
  prepare(): Promise<World>;
  readonly processes: readonly [
    (connection: Connection) => Promise<unknown>,
    (connection: Connection) => Promise<unknown>,
  ];
  readonly next: (connection: Connection) => Promise<unknown>;
  /** How often the object has been reached once the next run has succeeded, this time included. */
  readonly reached: number;
}): Promise<Raced> {
  const raced: Raced = {
    schedules: 0,
    succeeded: [0, 0, 0],
    next: {},
    violations: [],
    namespaces: 0,
    wrong: 0,
  };
  raced.schedules = await interleavings({
    prepare: () => input.prepare(),
    processes: input.processes,
    after: async (world, outcomes) => {
      const succeeded = outcomes.filter((outcome) => outcome.ok).length as 0 | 1 | 2;
      raced.succeeded[succeeded] += 1;
      const next = refusalOf(await attempt(() => input.next(upwind(world))));
      raced.next[next] = (raced.next[next] ?? 0) + 1;
      raced.violations.push(...audit(world.provider, world.project));
      raced.namespaces = Math.max(raced.namespaces, world.provider.provisioned.length);
      if (next === 'ok' && reached(world) !== input.reached) {
        raced.wrong += 1;
      }
    },
  });
  return raced;
}

describe('the lifecycle of a Durable Object owner', () => {
  beforeEach(() => {
    // The project lock says what it kept, and why, each time a write's outcome is unknown.
    vi.spyOn(console, 'warn').mockImplementation(() => {
      // Kept out of the test output.
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('what a deploy does with what it finds', () => {
    it('makes an owner where none is recorded: the record first, then the Worker, then its id', async () => {
      const world = emptyWorld();

      await deploy(upwind(world), PROJECT, first, { claim: () => 'claim-1' });

      const [namespace] = world.provider.provisioned;

      expect(writesSince(world, WRITE.intent)).toStrictEqual([
        `PUT /r2/buckets/${BUCKET}/objects/${OWNER_KEY}`,
        'POST /workers/workers',
        `PUT /workers/scripts/${OWNER}`,
        `PUT /r2/buckets/${BUCKET}/objects/${OWNER_KEY}`,
        `PUT /workers/scripts/${functionWorker(PROJECT, first.id)}`,
        `PUT /workers/scripts/${EDGE}`,
        'DELETE /r2/buckets/upwind--shop--deploy-lock',
      ]);
      expect(markOf(world.provider, PROJECT)).toStrictEqual({
        v: 2,
        project: PROJECT,
        made: {},
        pending: [],
        durableObjects: {
          [BINDING]: { worker: OWNER, claim: 'claim-1', namespaceId: namespace?.id },
        },
      });
      expect(world.provider.workers.get(OWNER)?.tags).toContain('upwind:claim=claim-1');
      expect(world.provider.provisioned).toHaveLength(1);
      expect(reach(world)).toBe(1);
    });

    it.each([
      ['no tag', []],
      [
        "tags that read as this project's",
        ['upwind:project=shop', 'upwind:durable-object=COUNTERS'],
      ],
    ])(
      "refuses a Worker of the owner's name that the mark does not record, with %s",
      async (_, tags) => {
        const world = emptyWorld();
        world.provider.outside.makeWorker(OWNER, { tags, className: DURABLE_OBJECT_EXPORT });

        const outcome = await attempt(() => deploy(upwind(world), PROJECT, first));

        expect(refusalOf(outcome)).toBe('foreign');
        expect(audit(world.provider, PROJECT, { foreign: [OWNER] })).toStrictEqual([]);
        expect(recordOf(world)).toBeUndefined();
        expect(world.provider.workers.get(OWNER)?.madeBy).toBe('outside');
      },
    );

    it.each([
      ['never sent', { write: WRITE.claim, mode: 'crash-unsent' }, undefined],
      ['taken, its answer lost', { write: WRITE.claim, mode: 'lost' }, undefined],
      ['followed by an upload whose answer was lost', { write: WRITE.upload, mode: 'lost' }, 'ns'],
      [
        'uploaded, the run ending before it recorded the id',
        { write: WRITE.record, mode: 'crash-unsent' },
        'ns',
      ],
    ] as const)('finishes an owner whose making was %s', async (_, fault, left) => {
      const world = emptyWorld();
      const stopped = await attempt(() =>
        deploy(upwind(world, fault), PROJECT, first, { claim: () => 'claim-1' }),
      );
      const before = recordOf(world);
      operatorClears(world.provider, PROJECT);

      await deploy(upwind(world), PROJECT, first, { claim: () => 'claim-2' });

      const creations = world.provider.taken.filter((write) => write.path === '/workers/workers');

      expect(stopped.ok).toBe(false);
      // Recorded before anything was made, with no namespace: what the next run goes by.
      expect(before).toStrictEqual({ worker: OWNER, claim: 'claim-1' });
      expect(world.provider.provisioned.length - (left === 'ns' ? 1 : 0)).toBeLessThanOrEqual(1);
      expect(creations).toHaveLength(1);
      expect(world.provider.provisioned).toHaveLength(1);
      expect(recordOf(world)).toStrictEqual({
        worker: OWNER,
        claim: 'claim-1',
        namespaceId: world.provider.provisioned[0]?.id,
      });
      expect(reach(world)).toBe(1);
    });

    it('refuses a Worker that took the name without the recorded claim', async () => {
      const world = emptyWorld();
      await attempt(() =>
        deploy(upwind(world, { write: WRITE.claim, mode: 'crash-unsent' }), PROJECT, first),
      );
      operatorClears(world.provider, PROJECT);
      world.provider.outside.makeWorker(OWNER, { className: DURABLE_OBJECT_EXPORT });

      const outcome = await attempt(() => deploy(upwind(world), PROJECT, first));

      expect(refusalOf(outcome)).toBe('foreign');
      expect(audit(world.provider, PROJECT, { foreign: [OWNER] })).toStrictEqual([]);
      expect(recordOf(world)?.namespaceId).toBeUndefined();
    });

    it('writes nothing to an owner whose class code is the same, and only its code where it changed', async () => {
      const world = await deployed();
      const from = world.provider.taken.length;

      await deploy(upwind(world), PROJECT, { ...first, id: 'b1-again' });

      const unchanged = ownerWritesSince(world, from);

      await deploy(upwind(world), PROJECT, second);

      expect(unchanged).toStrictEqual([]);
      expect(ownerWritesSince(world, from)).toStrictEqual([`PUT /workers/scripts/${OWNER}`]);
      expect(world.provider.workers.get(OWNER)?.uploaded).toBe('code-2');
      expect(world.provider.provisioned).toHaveLength(1);
      expect(reach(world)).toBe(4);
    });

    it('refuses to make an empty owner in place of one that is gone', async () => {
      const world = await deployed();
      world.provider.outside.deleteWorker(OWNER);

      const outcome = await attempt(() => deploy(upwind(world), PROJECT, second));

      expect(refusalOf(outcome)).toBe('lost');
      expect(world.provider.workers.has(OWNER)).toBe(false);
      expect(world.provider.provisioned).toHaveLength(1);
      expect(recordOf(world)?.namespaceId).toBe(world.provider.provisioned[0]?.id);
    });

    it('refuses an owner made again under the same name, its tags copied', async () => {
      const world = await deployed();
      const from = world.provider.taken.length;
      replaceOutside(world, world.provider.workers.get(OWNER)?.tags);

      const outcome = await attempt(() => deploy(upwind(world), PROJECT, second));

      expect(refusalOf(outcome)).toBe('replaced');
      expect(ownerWritesSince(world, from)).toStrictEqual([]);
      expect(recordOf(world)?.namespaceId).toBe(world.provider.provisioned[0]?.id);
      expect(world.provider.workers.get(OWNER)?.uploaded).toBeUndefined();
    });

    it('refuses a build that no longer declares a recorded binding, and deletes nothing', async () => {
      const world = await deployed();

      const outcome = await attempt(() => deploy(upwind(world), PROJECT, stateless));

      expect(refusalOf(outcome)).toBe('undeclared');
      expect(world.provider.removed).toStrictEqual([]);
      expect(reach(world)).toBe(4);
    });

    it('writes nothing where the account cannot be read', async () => {
      const world = await deployed();
      const from = world.provider.taken.length;
      world.provider.unreadable = /durable_objects\/namespaces$/u;

      const outcome = await attempt(() => deploy(upwind(world), PROJECT, second));

      expect(refusalOf(outcome)).toMatch(/with 503/u);
      expect(writesSince(world, from)).toStrictEqual([
        'POST /r2/buckets',
        'DELETE /r2/buckets/upwind--shop--deploy-lock',
      ]);
    });
  });

  describe('destroy, and the deploy after it', () => {
    it('leaves every owner, its namespace and the mark that records them', async () => {
      const world = await deployed();
      const recorded = recordOf(world);

      const left = await destroy(upwind(world), PROJECT);

      expect(left).toStrictEqual([OWNER]);
      expect([...world.provider.workers.keys()]).toStrictEqual([OWNER]);
      expect([...(world.provider.buckets.get(BUCKET)?.keys() ?? [])]).toStrictEqual([OWNER_KEY]);
      expect(recordOf(world)).toStrictEqual(recorded);
      expect(world.provider.removed).toStrictEqual([]);

      await deploy(upwind(world), PROJECT, second);

      expect(world.provider.provisioned).toHaveLength(1);
      expect(reach(world)).toBe(4);
    });

    it('deletes the mark and the bucket of a project that owns nothing, as it does today', async () => {
      const world = emptyWorld();
      await deploy(upwind(world), PROJECT, stateless);

      const mark = markOf(world.provider, PROJECT);

      await destroy(upwind(world), PROJECT);

      // No owner, no new version of the mark: every released version still reads it.
      expect(mark).toStrictEqual({ v: 1, project: PROJECT, made: {}, pending: [] });
      expect([...world.provider.buckets.keys()]).toStrictEqual([]);
      expect([...world.provider.workers.keys()]).toStrictEqual([]);
    });
  });

  describe('rollback', () => {
    it('goes back to a build bound to the same owner, and writes nothing of the owner', async () => {
      const world = await deployed();
      await deploy(upwind(world), PROJECT, second);
      const from = world.provider.taken.length;

      await rollback(upwind(world), PROJECT, first);

      expect(ownerWritesSince(world, from)).toStrictEqual([]);
      expect(world.provider.workers.get(EDGE)?.bindings[0]?.service).toBe(
        functionWorker(PROJECT, first.id),
      );
      // The older build's Function, the newest deploy's class code, the same stored objects.
      expect(world.provider.workers.get(OWNER)?.uploaded).toBe('code-2');
      expect(reach(world)).toBe(4);
    });

    it.each([
      { state: 'gone', why: 'lost', tags: undefined },
      { state: 'made again under its name', why: 'replaced', tags: [] },
    ])(
      'is refused where the owner is $state, and leaves the edge where it was',
      async ({ why, tags }) => {
        const world = await deployed();
        await deploy(upwind(world), PROJECT, second);
        world.provider.outside.deleteWorker(OWNER);
        putBackOutside(world, tags);

        const outcome = await attempt(() => rollback(upwind(world), PROJECT, first));

        expect(refusalOf(outcome)).toBe(why);
        expect(world.provider.workers.get(EDGE)?.bindings[0]?.service).toBe(
          functionWorker(PROJECT, second.id),
        );
      },
    );

    it('asks nothing of an owner the build gone back to does not bind', async () => {
      const world = emptyWorld();
      await deploy(upwind(world), PROJECT, stateless);
      await deploy(upwind(world), PROJECT, first);
      world.provider.outside.deleteWorker(OWNER);

      await rollback(upwind(world), PROJECT, stateless);

      expect(world.provider.workers.get(EDGE)?.bindings[0]?.service).toBe(
        functionWorker(PROJECT, stateless.id),
      );
    });
  });

  describe('an owner deleted, and made again under the same name', () => {
    it('is not deleted while a Function still binds its class, and stays the project’s', async () => {
      const world = await deployed();
      const recorded = recordOf(world);

      const outcome = await attempt(() => removeOwner(upwind(world), PROJECT, BINDING));

      expect(refusalOf(outcome)).toMatch(/with 409/u);
      expect(world.provider.removed).toStrictEqual([]);
      expect(recordOf(world)).toStrictEqual(recorded);
      expect(reach(world)).toBe(4);
    });

    it('is a new owner: another claim, another namespace, and nothing stored', async () => {
      const world = await deployed();
      const old = recordOf(world);
      await destroy(upwind(world), PROJECT);

      await removeOwner(upwind(world), PROJECT, BINDING);

      const forgotten = recordOf(world);

      await deploy(upwind(world), PROJECT, first);

      expect(forgotten).toBeUndefined();
      expect(recordOf(world)?.claim).not.toBe(old?.claim);
      expect(recordOf(world)?.namespaceId).not.toBe(old?.namespaceId);
      expect(world.provider.provisioned).toHaveLength(2);
      expect(world.provider.removed.map((removal) => removal.namespace.id)).toStrictEqual([
        old?.namespaceId,
      ]);
      expect(reach(world)).toBe(1);
      expect(audit(world.provider, PROJECT, { removalAsked: true })).toStrictEqual([]);
    });
  });

  describe('another project', () => {
    it('has an owner, a namespace and a mark of its own under the same binding, deployed at once', async () => {
      const world = emptyWorld();

      const [shop, blog] = await Promise.all([
        deploy(upwind(world), PROJECT, first),
        deploy(upwind(world), 'blog', first),
      ]);

      reach(world);
      reach(world);
      await destroy(upwind(world), PROJECT);

      expect(shop[0]?.worker).not.toBe(blog[0]?.worker);
      expect(shop[0]?.namespaceId).not.toBe(blog[0]?.namespaceId);
      expect(reach(world, 'blog')).toBe(1);
      expect(markOf(world.provider, 'blog')?.durableObjects?.[BINDING]?.worker).toBe(
        blog[0]?.worker,
      );
      expect(audit(world.provider, 'blog')).toStrictEqual([]);
      expect([...world.provider.workers.keys()]).toContain(blog[0]?.worker);
    });

    it('is refused the owners a bucket marks for a project of another name', async () => {
      const world = await deployed();
      const from = world.provider.taken.length;
      const mark = { ...markOf(world.provider, PROJECT), project: 'other' };
      world.provider.buckets
        .get(BUCKET)
        ?.set(OWNER_KEY, new TextEncoder().encode(JSON.stringify(mark)));

      const outcome = await attempt(() => deploy(upwind(world), PROJECT, second));

      expect(refusalOf(outcome)).toBe('bucket');
      expect(ownerWritesSince(world, from)).toStrictEqual([]);
    });

    it('is the second of two runs of one project, and is held at the lock', async () => {
      const world = emptyWorld();
      const held: { release?: () => void } = {};
      world.provider.gate = (by, request) => {
        return by === 'holder' && request.write && world.provider.buckets.size > 0
          ? new Promise((resolve) => {
              held.release = resolve;
            })
          : Promise.resolve();
      };
      const holder = deploy(world.provider.connect('holder'), PROJECT, first);
      await vi.waitFor(() => {
        expect(held.release).toBeDefined();
      });

      const outcome = await attempt(() => deploy(upwind(world), PROJECT, first));
      world.provider.gate = undefined;
      held.release?.();
      await holder;

      expect(refusalOf(outcome)).toMatch(/could not acquire the project lock/u);
      expect(world.provider.provisioned).toHaveLength(1);
    });
  });

  describe('every way a write can fail', () => {
    // Each write of the command: never sent, or taken with its answer lost, the process going on
    // or ending there. Then the same again in the run after it.
    it.each([
      { scenario: SCENARIOS.firstDeploy, writes: 10, cases: 1640 },
      { scenario: SCENARIOS.newCode, writes: 5, cases: 420 },
      { scenario: SCENARIOS.destroyThenDeploy, writes: 9, cases: 1332 },
      { scenario: SCENARIOS.rollback, writes: 3, cases: 156 },
      { scenario: SCENARIOS.deletion, writes: 13, cases: 2756 },
    ])(
      '$scenario.name: one or two failed writes are recovered from, nothing lost, doubled or taken',
      async ({ scenario, writes, cases }) => {
        const explored = await explore(scenario, { pairs: true });

        expect(explored).toStrictEqual({
          writes,
          cases,
          worst: 3,
          violations: [],
          wrong: [],
          stuck: 0,
        });
      },
      120_000,
    );

    // A write the run gave up on, which the account takes later all the same. The lock is kept for
    // exactly this, and a person who deletes it before the write has landed is who lets it happen.
    it.each([
      { scenario: SCENARIOS.firstDeploy, late: 'before-second' },
      { scenario: SCENARIOS.newCode, late: 'before-second' },
      { scenario: SCENARIOS.newCode, late: 'after-second' },
    ] as const)(
      '$scenario.name: a write given up on that lands $late run changes nothing',
      async ({ scenario, late }) => {
        const explored = await explore(scenario, { late });

        expect(explored).toMatchObject({ violations: [], wrong: [], stuck: 0 });
      },
    );

    it('a first deploy: a mark written late over a finished one stops later runs, and loses nothing', async () => {
      const explored = await explore(SCENARIOS.firstDeploy, { late: 'after-second' });

      // The bucket's first mark, and the record of the claim: either, landing after the run that
      // finished the owner, leaves a mark that no longer names the Worker the account holds. Every
      // later run refuses it as somebody else's. Nothing is deleted, doubled or taken; a person
      // has to say whose it is.
      expect(explored).toMatchObject({ cases: 10, violations: [], wrong: [], stuck: 2 });
    });
  });

  describe('two runs with nothing keeping them apart', () => {
    // The lock is what keeps two runs apart. These are the runs a lock deleted too early lets in.
    it('never doubles or takes an owner, whatever order two first deploys write in', async () => {
      const raced = await race({
        prepare: async () => {
          const world = emptyWorld();
          await deploy(upwind(world), PROJECT, stateless);
          return world;
        },
        processes: [
          (connection) =>
            deploy(connection, PROJECT, first, { lock: false, claim: () => 'claim-a' }),
          (connection) =>
            deploy(connection, PROJECT, first, { lock: false, claim: () => 'claim-b' }),
        ],
        next: (connection) => deploy(connection, PROJECT, first),
        reached: 1,
      });

      // In 24 orders one run's record of its claim lands over the other's finished record: the
      // owner stays, served and whole, and the next run refuses it until a person says whose it is.
      expect(raced).toStrictEqual({
        schedules: 248,
        succeeded: [0, 188, 60],
        next: { ok: 224, foreign: 24 },
        violations: [],
        namespaces: 1,
        wrong: 0,
      });
    }, 120_000);

    it('never loses an owner or its objects to a destroy that runs beside a deploy', async () => {
      const raced = await race({
        prepare: () => deployed(),
        processes: [
          (connection) => deploy(connection, PROJECT, second, { lock: false }),
          (connection) => destroy(connection, PROJECT, { lock: false }),
        ],
        next: (connection) => deploy(connection, PROJECT, second),
        reached: 4,
      });

      expect(raced).toStrictEqual({
        schedules: 36,
        succeeded: [0, 0, 36],
        next: { ok: 36 },
        violations: [],
        namespaces: 1,
        wrong: 0,
      });
    }, 120_000);
  });

  describe('what each weaker rule lets through', () => {
    it("a name alone: a Worker somebody else made under the owner's name is uploaded to", async () => {
      const world = emptyWorld();
      world.provider.outside.makeWorker(OWNER);

      const outcome = await attempt(() =>
        deploy(upwind(world), PROJECT, first, { weaken: 'name-only' }),
      );

      expect(outcome.ok).toBe(true);
      expect(audit(world.provider, PROJECT, { foreign: [OWNER] }).join('\n')).toMatch(
        /wrote to shop-do-[\da-f]+, which is not the project's: PUT/u,
      );
    });

    it.each(['name-only', 'no-namespace-id'] as const)(
      '%s: an owner made again under the same name is served as if nothing had been stored',
      async (weaken) => {
        const world = await deployed({ weaken });
        replaceOutside(world);

        const outcome = await attempt(() => deploy(upwind(world), PROJECT, second, { weaken }));

        // Three reaches were stored. They are gone, and the deploy said nothing.
        expect(outcome.ok).toBe(true);
        expect(reach(world)).toBe(1);
      },
    );

    it('no namespace id: an owner that is gone is made again, empty, without a word', async () => {
      const world = await deployed({ weaken: 'no-namespace-id' });
      world.provider.outside.deleteWorker(OWNER);

      const outcome = await attempt(() =>
        deploy(upwind(world), PROJECT, second, { weaken: 'no-namespace-id' }),
      );

      expect(outcome.ok).toBe(true);
      expect(world.provider.provisioned).toHaveLength(2);
      expect(reach(world)).toBe(1);
    });

    it('no record before the making: a run stopped in between leaves an owner no run takes up', async () => {
      const world = emptyWorld();
      const options = { weaken: 'no-intent' } as const;
      // Without the record of the claim, the Worker is made by the run's fourth write.
      const made = { write: WRITE.intent, mode: 'crash-lost' } as const;

      const recovery = await recover(
        world,
        (connection) => deploy(connection, PROJECT, first, options),
        {
          faults: [made],
        },
      );

      expect(recovery.runs).toBeGreaterThan(MAX_RUNS);
      expect(recovery.failures.at(-1)).toMatch(/the owner mark records nothing of COUNTERS/u);
      expect(recovery.violations).toStrictEqual([]);
    });

    it("a destroy that forgets the mark, as today's does: the owner it left is refused afterwards", async () => {
      const world = await deployed();
      await destroy(upwind(world), PROJECT, { weaken: 'destroy-forgets' });

      const outcome = await attempt(() => deploy(upwind(world), PROJECT, second));

      // What was stored is all there, and out of the project's reach.
      expect(refusalOf(outcome)).toBe('foreign');
      expect(world.provider.namespaceOf(OWNER, DURABLE_OBJECT_EXPORT)?.objects.get('room')).toBe(3);
    });
  });

  describe('a tagged migration, or a declared export', () => {
    it.each([
      [{ format: 'migrations' }],
      [{ format: 'exports' }],
      [{ format: 'migrations', bindBy: 'namespace-id' }],
    ] as const)('recovers a first deploy from any failed write with %o', async (options) => {
      const explored = await explore(SCENARIOS.firstDeploy, { options });

      expect(explored).toStrictEqual({
        writes: 10,
        cases: 40,
        worst: 2,
        violations: [],
        wrong: [],
        stuck: 0,
      });
    });

    it.each([
      // Refused by the tag it no longer follows.
      ['migrations', 412],
      // Taken, and found to have nothing left to do.
      ['exports', 200],
    ] as const)(
      '%s: the upload that provisions the class, arriving again late, is answered %i and provisions nothing',
      async (format, status) => {
        const world = emptyWorld();
        const options = { format, claim: () => 'claim-1' };
        await attempt(() =>
          deploy(upwind(world, { write: WRITE.upload, mode: 'late' }), PROJECT, first, options),
        );
        operatorClears(world.provider, PROJECT);
        await deploy(upwind(world), PROJECT, first, options);

        const answered = await world.provider.deliverLate();

        expect(answered).toStrictEqual([status]);
        expect(world.provider.provisioned).toHaveLength(1);
        expect(audit(world.provider, PROJECT)).toStrictEqual([]);
        expect(reach(world)).toBe(1);
      },
    );

    it.each([
      // A new namespace, with nothing in it, and nothing to say so.
      ['class', 1],
      // No namespace at all: the request fails, and somebody finds out.
      ['namespace-id', -1],
    ] as const)(
      'a Function bound by %s reaches %i once its owner is made again under the same name',
      async (bindBy, count) => {
        const world = await deployed({ bindBy });
        replaceOutside(world);

        expect(reached(world)).toBe(count);
      },
    );
  });
});
