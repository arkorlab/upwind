/** The options every command of the harness takes, read the same way by each. */
import path from 'node:path';
import { parseArgs } from 'node:util';

import { FIXTURES, type FixtureName, isFixtureName } from '../probes/index.ts';
import { type Target, targetNamed, TARGETS } from '../targets/index.ts';
import { assertOutsideRepository, defaultWorkDir } from './workspace.ts';

export interface CommonOptions {
  readonly workDir: string;
  readonly fixtures: readonly FixtureName[];
  readonly targets: readonly Target[];
}

export const COMMON_OPTIONS = {
  'work-dir': { type: 'string' },
  fixtures: { type: 'string' },
  targets: { type: 'string' },
} as const;

function list(value: string | undefined): string[] | undefined {
  return value
    ?.split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
}

export function commonOptions(values: {
  'work-dir'?: string | undefined;
  fixtures?: string | undefined;
  targets?: string | undefined;
}): CommonOptions {
  // Before anything is written or started: every command is measured through `/proc`, and one that
  // found it missing with an install already running would leave that install behind.
  if (process.platform !== 'linux') {
    throw new Error(
      `this benchmark reads the memory of what it runs from /proc, which ${process.platform} does not have; run it on Linux`,
    );
  }
  const workDir = path.resolve(values['work-dir'] ?? defaultWorkDir());
  assertOutsideRepository(workDir);
  const fixtures = list(values.fixtures) ?? [...FIXTURES];
  for (const fixture of fixtures) {
    if (!isFixtureName(fixture)) {
      throw new Error(`no fixture named ${fixture}; there are ${FIXTURES.join(', ')}`);
    }
  }
  const targets = list(values.targets)?.map((name) => targetNamed(name)) ?? [...TARGETS];
  return { workDir, fixtures: fixtures as FixtureName[], targets };
}

export { parseArgs };
