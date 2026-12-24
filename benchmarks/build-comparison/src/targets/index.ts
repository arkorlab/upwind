/** Every target, in the order the reports list them: the baseline first. */
import { next } from './next.ts';
import { opennext } from './opennext.ts';
import type { Target, TargetName } from './types.ts';
import { upwind } from './upwind.ts';
import { vinext } from './vinext.ts';

export const TARGETS: readonly Target[] = [next, upwind, opennext, vinext];

export function targetNamed(name: string): Target {
  const target = TARGETS.find((candidate) => candidate.name === name);
  if (target === undefined) {
    throw new Error(
      `no target named ${name}; there are ${TARGETS.map((candidate) => candidate.name).join(', ')}`,
    );
  }
  return target;
}

export function isTargetName(name: string): name is TargetName {
  return TARGETS.some((candidate) => candidate.name === name);
}

export type { Target, TargetName } from './types.ts';
