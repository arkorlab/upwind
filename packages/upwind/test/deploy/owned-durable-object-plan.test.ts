/* eslint-disable unicorn/no-keyword-prefix -- Matches the Durable Object bundle and upload fields. */
import { DURABLE_OBJECT_EXPORT } from '@stayingupwind/core/bundle';
import { describe, expect, it } from 'vitest';

import { planOwnedDurableObjects } from '../../src/deploy/owned-durable-object-plan.ts';

const counter = { name: 'COUNTER', module: 'src/counter.ts', className: 'Counter' };
const exportsFor = (...bindings: string[]) =>
  new Map(bindings.map((binding) => [binding, new Set([DURABLE_OBJECT_EXPORT])]));
const input = {
  project: 'shop',
  declarations: [counter],
  exportsByBinding: exportsFor(counter.name),
  reservedBindings: new Set<string>(),
};

function objectsOf(plan: ReturnType<typeof planOwnedDurableObjects>) {
  if (plan.status !== 'planned') {
    throw new Error(`Expected a plan, and got ${plan.problems.join(' ')}`);
  }
  return plan.objects;
}

describe('the Workers a build keeps its Durable Object classes in', () => {
  it('are named by the project and the binding, and export the one class name', () => {
    const plan = planOwnedDurableObjects(input);
    const [object] = objectsOf(plan);

    expect(plan).toStrictEqual({
      status: 'planned',
      objects: [
        {
          binding: 'COUNTER',
          ownerWorker: object?.ownerWorker,
          sourceClass: 'Counter',
          classExport: DURABLE_OBJECT_EXPORT,
          storage: 'sqlite',
        },
      ],
    });
    expect(object?.ownerWorker).toMatch(/^shop-do-[a-f\d]{24}$/u);
    expect(planOwnedDurableObjects(input)).toStrictEqual(plan);
  });

  it('stay the same through source refactoring, whatever is registered beside them', () => {
    const [before] = objectsOf(planOwnedDurableObjects(input));
    const renamedSource = { ...counter, className: 'CountersV2', module: 'src/state.ts' };
    const events = { ...counter, name: 'EVENTS', className: 'Events' };
    const objects = objectsOf(
      planOwnedDurableObjects({
        ...input,
        declarations: [events, renamedSource],
        exportsByBinding: exportsFor('EVENTS', 'COUNTER'),
      }),
    );

    expect(objects).toMatchObject([
      { binding: 'COUNTER', ownerWorker: before?.ownerWorker, sourceClass: 'CountersV2' },
      { binding: 'EVENTS' },
    ]);
  });

  it('are in a stable order, with bindings that differ only in case kept apart', () => {
    const declarations = [{ ...counter, name: 'counter' }, counter];
    const plan = planOwnedDurableObjects({
      ...input,
      declarations,
      exportsByBinding: exportsFor('counter', 'COUNTER'),
    });

    expect(plan).toStrictEqual(
      planOwnedDurableObjects({
        ...input,
        declarations: declarations.toReversed(),
        exportsByBinding: exportsFor('COUNTER', 'counter'),
      }),
    );

    const objects = objectsOf(plan);

    expect(objects.map((object) => object.binding)).toStrictEqual(['COUNTER', 'counter']);
    expect(new Set(objects.map((object) => object.ownerWorker)).size).toBe(2);
  });

  it('are none for a duplicate or a reserved binding', () => {
    expect(
      planOwnedDurableObjects({
        ...input,
        declarations: [counter, counter],
        reservedBindings: new Set(['COUNTER']),
      }),
    ).toStrictEqual({
      status: 'invalid',
      problems: [
        'Duplicate Durable Object binding "COUNTER".',
        'Durable Object binding "COUNTER" conflicts with an existing binding.',
      ],
    });
  });

  it('are none where a class entry is absent, mismatched or lacks the fixed export', () => {
    expect(planOwnedDurableObjects({ ...input, exportsByBinding: new Map() })).toMatchObject({
      status: 'invalid',
      problems: ['Durable Object binding "COUNTER" has no inspected entry module.'],
    });

    const incompleteExports = new Map([['COUNTER', new Set(['Counter'])]]);

    expect(
      planOwnedDurableObjects({ ...input, exportsByBinding: incompleteExports }),
    ).toMatchObject({
      status: 'invalid',
      problems: [
        'Durable Object binding "COUNTER" is missing bundled export "UpwindDurableObject".',
      ],
    });
    expect(
      planOwnedDurableObjects({ ...input, exportsByBinding: exportsFor('COUNTER', 'EXTRA') }),
    ).toMatchObject({
      status: 'invalid',
      problems: ['Inspected Durable Object entry "EXTRA" has no matching declaration.'],
    });
  });

  it('are none for a class that runs a Container', () => {
    const container = {
      image: { reference: 'docker.io/example/jobs:1' },
      instanceType: 'lite' as const,
      maxInstances: 1,
    };

    expect(
      planOwnedDurableObjects({ ...input, declarations: [{ ...counter, container }] }),
    ).toStrictEqual({
      status: 'invalid',
      problems: [
        'Durable Object binding "COUNTER" requires a Container, which a self-hosted deployment does not run yet.',
      ],
    });
  });

  it('are none for an invalid project or declaration name', () => {
    expect(planOwnedDurableObjects({ ...input, project: 'shop/@!' })).toMatchObject({
      status: 'invalid',
    });
    expect(
      planOwnedDurableObjects({
        ...input,
        declarations: [{ ...counter, name: '__proto__' }],
        exportsByBinding: exportsFor('__proto__'),
      }),
    ).toStrictEqual({
      status: 'invalid',
      problems: ['Invalid Durable Object declaration for binding "__proto__".'],
    });
  });

  it('are none for a build with no class', () => {
    expect(
      planOwnedDurableObjects({ ...input, declarations: [], exportsByBinding: new Map() }),
    ).toStrictEqual({ status: 'planned', objects: [] });
  });
});
