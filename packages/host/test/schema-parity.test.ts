import { describe, expect, it, vi } from 'vitest';
import * as zod from 'zod';

import core from '../../core/package.json' with { type: 'json' };
import * as s from '../../core/src/schema/index.ts';
import { type Answering, inputsFor, outcome } from './fixtures/schema-parity.ts';

/**
 * core's validator against zod, a schema at a time: core's entry points are evaluated twice, the
 * second time with zod in the validator's place, and every schema they export has to give the same
 * answer either way to every value made from it. `schema-features.test.ts` holds each part of the
 * validator to zod on its own; this asks what core makes of the parts, so a schema that comes to use
 * one no case there covers is still held to zod.
 */

const CORE = new URL('../../core/', import.meta.url);
const VALIDATOR = './schema';

type Exports = Readonly<Record<string, unknown>>;

/** Read off the package, so that an entry point added to it is asked without being named here. */
async function evaluate(): Promise<ReadonlyMap<string, Exports>> {
  const evaluated = new Map<string, Exports>();
  for (const [entry, file] of Object.entries(core.exports)) {
    if (entry !== VALIDATOR) {
      evaluated.set(entry, (await import(new URL(file, CORE).href)) as Exports);
    }
  }
  return evaluated;
}

const ours = await evaluate();
vi.resetModules();
vi.doMock(import('../../core/src/schema/index.ts'), () => ({ ...zod }) as unknown as typeof s);
const theirs = await evaluate();

function isSchema(value: unknown): value is s.Schema {
  return value instanceof s.Schema;
}

function isZod(value: unknown): value is Answering {
  return value instanceof zod.ZodType;
}

const SCHEMAS = [...ours].flatMap(([entry, exported]) => {
  return Object.entries(exported).flatMap(([name, schema]) => {
    return isSchema(schema)
      ? [{ name: `${entry} ${name}`, schema, counterpart: theirs.get(entry)?.[name] }]
      : [];
  });
});

describe('every schema core exports, against zod', () => {
  it('builds each with either library', () => {
    const names = SCHEMAS.map(({ name }) => name);

    expect(names).toContain('./bundle deploymentBundleSchema');
    expect(names).toContain('./manifest projectManifestSchema');
    expect(SCHEMAS.filter(({ counterpart }) => !isZod(counterpart))).toStrictEqual([]);
  });

  it.each(SCHEMAS)('$name', ({ schema, counterpart }) => {
    const other = counterpart as Answering;
    const inputs = inputsFor(schema);
    const differing = inputs
      .filter((input) => outcome(schema, input) !== outcome(other, input))
      .map((input) => [outcome(schema, input), outcome(other, input)]);

    expect(inputs.length).toBeGreaterThan(0);
    expect(differing).toStrictEqual([]);
  });
});
