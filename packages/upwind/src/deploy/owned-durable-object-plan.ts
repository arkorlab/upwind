/* eslint-disable unicorn/no-keyword-prefix -- `classExport` describes the Durable Object upload contract. */
import {
  DURABLE_OBJECT_EXPORT,
  type DurableObjectDeclaration,
  durableObjectDeclarationSchema,
} from '@stayingupwind/core/bundle';

import { objectOwnerName, PROJECT_NAME } from './names.ts';

/** One of the application's own Durable Object classes, and the Worker a deploy keeps it in. */
export interface OwnedObject {
  readonly binding: string;
  /** The same for every deployment (`objectOwnerName`): what keeps the namespace, and its data. */
  readonly ownerWorker: string;
  /** What the Worker exports the class as, whatever the application calls it. */
  readonly classExport: string;
  readonly storage: 'sqlite';
  /** The class in the application's source, for a message. */
  readonly sourceClass: string;
}

interface OwnedObjectPlanInput {
  readonly project: string;
  readonly declarations: readonly DurableObjectDeclaration[];
  /** Names observed by inspecting the emitted entry modules, without running them. */
  readonly exportsByBinding: ReadonlyMap<string, ReadonlySet<string>>;
  /** Binding names only. No secret values or namespace identifiers belong here. */
  readonly reservedBindings: ReadonlySet<string>;
}

type OwnedObjectPlan =
  | {
      readonly status: 'invalid';
      readonly problems: readonly string[];
    }
  | {
      readonly status: 'planned';
      readonly objects: readonly OwnedObject[];
    };

function compareBindings(a: string, b: string): number {
  return a.localeCompare(b, 'en', { caseFirst: 'upper' });
}

function checkDeclarations(input: OwnedObjectPlanInput, problems: string[]) {
  const bindings = new Map<string, DurableObjectDeclaration>();
  for (const object of input.declarations) {
    const binding = object.name;
    if (bindings.has(binding)) {
      problems.push(`Duplicate Durable Object binding "${binding}".`);
      continue;
    }
    bindings.set(binding, object);
    if (!durableObjectDeclarationSchema.safeParse(object).success) {
      problems.push(`Invalid Durable Object declaration for binding "${binding}".`);
      continue;
    }
    if (input.reservedBindings.has(binding)) {
      problems.push(`Durable Object binding "${binding}" conflicts with an existing binding.`);
    }
    if (object.container !== undefined) {
      problems.push(
        `Durable Object binding "${binding}" requires a Container, which a self-hosted deployment does not run yet.`,
      );
    }
    const exports = input.exportsByBinding.get(binding);
    if (exports === undefined) {
      problems.push(`Durable Object binding "${binding}" has no inspected entry module.`);
    } else if (!exports.has(DURABLE_OBJECT_EXPORT)) {
      problems.push(
        `Durable Object binding "${binding}" is missing bundled export "${DURABLE_OBJECT_EXPORT}".`,
      );
    }
  }
  const inspectedBindings = [...input.exportsByBinding.keys()].toSorted(compareBindings);
  for (const binding of inspectedBindings) {
    if (!bindings.has(binding)) {
      problems.push(`Inspected Durable Object entry "${binding}" has no matching declaration.`);
    }
  }

  return bindings;
}

/**
 * Which Worker each class of the build is kept in, in a stable order, or every reason it can be kept
 * in none.
 *
 * Nothing of what the account already holds is asked for here: a class is declared to Cloudflare the
 * same way whether or not its namespace is there yet (`WorkerExports`), and whether a Worker of that
 * name is the project's is the owner mark's to say (`ensureStores`).
 */
export function planOwnedDurableObjects(input: OwnedObjectPlanInput): OwnedObjectPlan {
  if (!PROJECT_NAME.test(input.project)) {
    return {
      status: 'invalid',
      problems: ['Invalid project name for a Durable Object owner Worker.'],
    };
  }

  const problems: string[] = [];
  const bindings = checkDeclarations(input, problems);
  if (problems.length > 0) {
    return { status: 'invalid', problems: problems.toSorted(compareBindings) };
  }

  const objects: OwnedObject[] = [];
  const names = new Set<string>();
  const sortedBindings = [...bindings].toSorted(([a], [b]) => compareBindings(a, b));
  for (const [binding, declaration] of sortedBindings) {
    const ownerWorker = objectOwnerName(input.project, binding);
    if (names.has(ownerWorker)) {
      return {
        status: 'invalid',
        problems: [`Durable Object owner Worker name collision: "${ownerWorker}".`],
      };
    }
    names.add(ownerWorker);
    objects.push({
      binding,
      ownerWorker,
      classExport: DURABLE_OBJECT_EXPORT,
      storage: 'sqlite',
      sourceClass: declaration.className,
    });
  }
  return { status: 'planned', objects };
}
