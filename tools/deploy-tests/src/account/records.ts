import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type { Stopped } from './summary.ts';

/**
 * What the deploy hooks of a shard recorded (`record.ts`): how many applications it had, and what
 * stage each attempt reached. Build includes preparation and installation.
 *
 * The records were written among the applications' own code, so each is taken for what it could be: a
 * plain file, small, of a suite this shard listed and a stage there is.
 */

const MAX_RECORD_BYTES = 4096;

export interface Records {
  readonly attempts: Readonly<Record<string, { build: number; deploy: number; served: number }>>;
  readonly deployments: number;
  readonly stopped: Readonly<Record<string, Stopped>>;
}

function recordIn(file: string): { readonly suite?: unknown; readonly stage?: unknown } {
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
  let deployments = 0;
  const names = existsSync(directory) ? readdirSync(directory) : [];
  for (const name of names) {
    const { suite, stage } = recordIn(path.join(directory, name));
    if (typeof suite === 'string' && suites.has(suite)) {
      if (stage !== 'build' && stage !== 'deploy' && stage !== 'served') continue;
      const counts = (attempts[suite] ??= { build: 0, deploy: 0, served: 0 });
      counts[stage] += 1;
      deployments += 1;
      // An application that was not built is the reason of a suite whose next one was not deployed.
      if (stage === 'build' || (stage === 'deploy' && stopped[suite] === undefined)) {
        stopped[suite] = stage;
      }
    }
  }
  return { deployments, stopped, attempts };
}
