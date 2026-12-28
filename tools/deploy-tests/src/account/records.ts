import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type { Stopped } from './summary.ts';

/**
 * What the deploy hooks of a shard recorded (`record.ts`): how many applications it had, what
 * stopped those that were never served, and which were split across Functions.
 *
 * The records were written among the applications' own code, so each is taken for what it could be: a
 * plain file, small, of a suite this shard listed and a stage there is.
 */

const MAX_RECORD_BYTES = 4096;
/** Far past any split there is: 32 Functions are the most an application is split across. */
const MAX_FUNCTIONS = 999;

export interface Records {
  readonly deployments: number;
  readonly stopped: Readonly<Record<string, Stopped>>;
  /** Of each suite whose application was split, across how many Functions: the most, of several. */
  readonly split: Readonly<Record<string, number>>;
}

interface Recorded {
  readonly suite?: unknown;
  readonly stage?: unknown;
  readonly functions?: unknown;
}

function isSplit(functions: unknown): functions is number {
  return (
    Number.isSafeInteger(functions) && Number(functions) > 1 && Number(functions) <= MAX_FUNCTIONS
  );
}

function recordIn(file: string): Recorded {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > MAX_RECORD_BYTES) {
    return {};
  }
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return typeof value === 'object' && value !== null ? value : {};
  } catch {
    return {};
  }
}

export function readRecords(directory: string, suites: ReadonlySet<string>): Records {
  const stopped: Record<string, Stopped> = {};
  const split: Record<string, number> = {};
  let deployments = 0;
  const names = existsSync(directory) ? readdirSync(directory) : [];
  for (const name of names) {
    const { suite, stage, functions } = recordIn(path.join(directory, name));
    if (typeof suite === 'string' && suites.has(suite)) {
      deployments += 1;
      // An application that was not built is the reason of a suite whose next one was not deployed.
      if (stage === 'build' || (stage === 'deploy' && stopped[suite] === undefined)) {
        stopped[suite] = stage;
      }
      if (isSplit(functions)) {
        split[suite] = Math.max(split[suite] ?? 0, functions);
      }
    }
  }
  return { deployments, stopped, split };
}
