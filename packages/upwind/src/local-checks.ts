import path from 'node:path';

import { packageManagerOf } from '@stayingupwind/telemetry';

import { buildAndPreview } from './migrate/steps.ts';
import { printable } from './printable.ts';

/** Keep the runner and directory the developer just used, including `upwind dev apps/site`. */
export function localChecks(projectDir: string): {
  readonly build: string;
  readonly check: string;
  readonly preview: string;
} {
  const { name } = packageManagerOf(process.env);
  const manager = name === 'pnpm' || name === 'yarn' || name === 'bun' ? name : 'npm';
  const directory = path.relative(process.cwd(), projectDir) || '.';
  return buildAndPreview(manager, printable(directory));
}
