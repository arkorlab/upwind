/* eslint-disable unicorn/no-keyword-prefix -- classExport and newSqliteClasses describe the Durable Object upload contract. */
import { createHash } from 'node:crypto';

import {
  DURABLE_OBJECT_EXPORT,
  type DurableObjectDeclaration,
  durableObjectDeclarationSchema,
} from '@stayingupwind/core/bundle';

import { PROJECT_NAME } from './names.ts';

interface OwnedObjectPreview {
  readonly binding: string;
  readonly ownerWorker: string;
  readonly classExport: string;
  readonly storage: 'sqlite';
  readonly sourceClass: string;
  /** Only if absent: a dry run does not read what the account already has. */
  readonly migration: {
    readonly kind: 'initial-if-absent';
    readonly newSqliteClasses: readonly [string];
  };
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
      readonly status: 'preview';
      readonly priorState: 'unverified';
      readonly objects: readonly OwnedObjectPreview[];
    };

const OWNER_SUFFIX_LENGTH = 24;

function ownerName(project: string, binding: string): string {
  // The exact binding identity stays stable through source refactors and distinct across case.
  // Hashing keeps bindings of up to 64 characters inside the Worker's 63-character limit.
  const suffix = createHash('sha256').update(binding).digest('hex').slice(0, OWNER_SUFFIX_LENGTH);
  return `${project}-do-${suffix}`;
}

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
        `Durable Object binding "${binding}" requires a Container; this preview is SQLite-only.`,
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

/** Preview only: a plan is not authorization to mutate an account. */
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

  const objects: OwnedObjectPreview[] = [];
  const names = new Set<string>();
  const sortedBindings = [...bindings].toSorted(([a], [b]) => compareBindings(a, b));
  for (const [binding, declaration] of sortedBindings) {
    const ownerWorker = ownerName(input.project, binding);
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
      migration: { kind: 'initial-if-absent', newSqliteClasses: [DURABLE_OBJECT_EXPORT] },
    });
  }
  return {
    status: 'preview',
    priorState: 'unverified',
    objects,
  };
}
