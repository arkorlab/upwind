import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type { Stopped } from './summary.ts';
import { onlyVersions, type Versions } from './versions.ts';

/**
 * What the deploy hooks of a shard recorded (`record.ts`): how many applications it had, and what
 * stage each attempt reached. Build includes preparation and installation.
 *
 * The records were written among the applications' own code, so each is taken for what it could be: a
 * plain file, small, of a suite this shard listed and a stage there is.
 */

const MAX_RECORD_BYTES = 4096;

export interface ObservedAttempt {
  readonly suite: string;
  readonly stage: 'build' | 'deploy' | 'served';
  readonly versions: Versions;
}

export interface Records {
  readonly observed: readonly ObservedAttempt[];
  readonly attempts: Readonly<Record<string, { build: number; deploy: number; served: number }>>;
  readonly deployments: number;
  readonly stopped: Readonly<Record<string, Stopped>>;
}

function recordIn(file: string): {
  readonly suite?: unknown;
  readonly stage?: unknown;
  readonly versions?: unknown;
} {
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
  const attempts: Record<string, { build: number; deploy: number; served: number }> = {};
  const observed: ObservedAttempt[] = [];
  let deployments = 0;
  const names = existsSync(directory) ? readdirSync(directory) : [];
  for (const name of names) {
    const { suite, stage, versions } = recordIn(path.join(directory, name));
    if (typeof suite !== 'string' || !suites.has(suite)) continue;
    if (stage !== 'build' && stage !== 'deploy' && stage !== 'served') continue;
    if (versions !== undefined) observed.push({ suite, stage, versions: onlyVersions(versions) });
    attempts[suite] ??= { build: 0, deploy: 0, served: 0 };
    attempts[suite][stage] += 1;
    deployments += 1;
    // Keep build priority for readers of the legacy summary. Preserve every attempt above.
    if (stage === 'build' || (stage === 'deploy' && stopped[suite] === undefined)) {
      stopped[suite] = stage;
    }
  }
  return { deployments, stopped, attempts, observed };
}
