/* eslint-disable unicorn/no-keyword-prefix -- Matches the Durable Object bundle and migration fields. */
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

function firstObject() {
  const plan = planOwnedDurableObjects(input);
  if (plan.status !== 'preview' || plan.objects[0] === undefined) {
    throw new Error('Expected a preview with one object');
  }
  return plan.objects[0];
}

describe('owned Durable Object deployment preview', () => {
  it('previews a stable owner and conditional SQLite initialization while prior state is unknown', () => {
    const preview = planOwnedDurableObjects(input);

    expect(preview).toStrictEqual({
      status: 'preview',
      priorState: 'unverified',
      objects: [
        {
          binding: 'COUNTER',
          ownerWorker: firstObject().ownerWorker,
          sourceClass: 'Counter',
          classExport: DURABLE_OBJECT_EXPORT,
          storage: 'sqlite',
          migration: { kind: 'initial-if-absent', newSqliteClasses: [DURABLE_OBJECT_EXPORT] },
        },
      ],
    });
    expect(firstObject().ownerWorker).toMatch(/^shop-do-[a-f\d]{24}$/u);
    expect(planOwnedDurableObjects(input)).toStrictEqual(preview);
  });

  it('keeps the owner through source refactoring and beside new bindings', () => {
    const before = firstObject();
    const renamedSource = { ...counter, className: 'CountersV2', module: 'src/state.ts' };
    const events = { ...counter, name: 'EVENTS', className: 'Events' };

    expect(
      planOwnedDurableObjects({
        ...input,
        declarations: [events, renamedSource],
        exportsByBinding: exportsFor('EVENTS', 'COUNTER'),
      }),
    ).toMatchObject({
      status: 'preview',
      objects: [
        {
          binding: 'COUNTER',
          ownerWorker: before.ownerWorker,
          sourceClass: 'CountersV2',
        },
        { binding: 'EVENTS' },
      ],
    });
  });

  it('sorts mappings without collapsing bindings that differ only in case', () => {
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

    const objects = plan.status === 'preview' ? plan.objects : [];

    expect(objects.map((object) => object.binding)).toStrictEqual(['COUNTER', 'counter']);
    expect(new Set(objects.map((object) => object.ownerWorker)).size).toBe(2);
  });

  it('rejects duplicate and reserved bindings before producing migration suggestions', () => {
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

  it('fails closed when a class entry is absent, mismatched or lacks the fixed export', () => {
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

  it('rejects invalid project or declaration names', () => {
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

  it('keeps empty plans empty', () => {
    expect(
      planOwnedDurableObjects({
        ...input,
        declarations: [],
        exportsByBinding: new Map(),
      }),
    ).toStrictEqual({ status: 'preview', priorState: 'unverified', objects: [] });
  });
});
