import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { exists } from '../fs.ts';

const MAX_TICKET_BYTES = 64;
const SLOT_NAME = /^target-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u;

export async function ensureBuildDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  if (!(await lstat(directory)).isDirectory())
    throw new Error(`Rust route build path must be a directory: ${directory}`);
}

/** A random generation belongs to this invocation until its name is published by the link plan.
 * Previously published caches and deterministic transitions can already be in use elsewhere. */
export async function withCargoCache<T>(
  output: string,
  plan: { readonly cache: string | null; readonly isProvisional: () => boolean },
  use: (directory: string, intermediate: string) => Promise<T>,
): Promise<T> {
  if (plan.cache === null) return use(output, path.join(path.dirname(output), 'cargo-build'));
  const root = path.join(output, 'linked-cargo');
  await ensureBuildDirectory(root);
  const directory = path.join(root, plan.cache);
  const intermediate = path.join(directory, 'build');
  if (!plan.isProvisional()) {
    await ensureBuildDirectory(directory);
    return use(directory, intermediate);
  }
  await mkdir(directory);
  try {
    return await use(directory, intermediate);
  } finally {
    if (plan.isProvisional()) await rm(directory, { recursive: true, force: true });
  }
}

async function takeIdleTarget(root: string, idle: string, ticket: string): Promise<string> {
  try {
    await rename(idle, ticket);
    const info = await lstat(ticket);
    if (info.isDirectory()) {
      await rename(ticket, `${ticket}.invalid`);
    } else if (info.isFile() && info.size <= MAX_TICKET_BYTES) {
      const name = await readFile(ticket, 'utf8');
      if (SLOT_NAME.test(name)) {
        const target = path.join(root, name);
        if ((await lstat(target)).isDirectory()) return target;
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  // An absent, corrupt, or partially cleared cache starts cold. Never follow its pointer.
  await rm(ticket, { force: true });
  const name = `target-${randomUUID()}`;
  const target = path.join(root, name);
  await mkdir(target);
  await writeFile(ticket, name, { flag: 'wx' });
  return target;
}

async function returnTarget(target: string, triple: string, idle: string, ticket: string) {
  // Newer Cargo stores these fingerprints in CARGO_BUILD_BUILD_DIR instead.
  if (await exists(path.join(target, triple, 'release', '.fingerprint'))) {
    try {
      await link(ticket, idle);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  await rm(target, { recursive: true, force: true });
}

/** Pre-1.91 Cargo keeps intermediates in --target-dir. Keep one idle directory at its original
 * absolute path because build scripts can embed OUT_DIR. Taking the ticket never waits:
 * simultaneous callers and builds following an interruption can always start a private target. */
export async function withCargoTarget<T>(
  root: string,
  triple: string,
  build: (target: string) => Promise<T>,
  retain?: (result: T) => boolean,
): Promise<T> {
  await ensureBuildDirectory(root);
  const idle = path.join(root, 'idle');
  const ticket = path.join(root, `ticket-${randomUUID()}`);
  try {
    const target = await takeIdleTarget(root, idle, ticket);
    let result: T;
    try {
      result = await build(target);
    } catch (error) {
      try {
        await returnTarget(target, triple, idle, ticket);
      } catch {
        // Keep the original Cargo error when cleanup also fails.
      }
      throw error;
    }
    if (retain?.(result) === false) await rm(target, { recursive: true, force: true });
    else await returnTarget(target, triple, idle, ticket);
    return result;
  } finally {
    await rm(ticket, { force: true });
  }
}
