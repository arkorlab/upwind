import path from 'node:path';

import { isBlobModule } from './blobs.ts';
import type { CodeContents } from './dependencies.ts';

/** What makes a Function as large as it is, for the message that refuses one (`auditFunctionSize`). */

const KIB = 1024;
export const MIB = KIB * KIB;
const MIB_DIGITS = 1;
/** Enough to show where the room went without printing the whole record. */
const HEAVIEST = 5;

export function mib(bytes: number): string {
  return `${(bytes / MIB).toFixed(MIB_DIGITS)} MiB`;
}

/** Something a Function is made of, by its name, and what it weighs. */
interface Part {
  readonly name: string;
  readonly bytes: number;
}

/** The heaviest few of `parts`, each with what it weighs. */
export function heaviest(parts: readonly Part[]): string {
  return parts
    .toSorted((left, right) => right.bytes - left.bytes)
    .slice(0, HEAVIEST)
    .map(({ name, bytes }) => `${name} (${mib(bytes)})`)
    .join(', ');
}

/**
 * The modules of one kind, where they weigh more together than any module by itself: the files of one
 * name, or the pages and public files, which are named by their digests (`blobModuleName`). Each is
 * too small to be named among the heaviest: 200 routes that may render 800 client components between
 * them carried 98 MiB of `page_client-reference-manifest.json`, and 700 files of 100 KiB in `public/`
 * are more than a Function holds.
 */
export function heaviestKind(modules: readonly Part[]): string[] {
  const kinds = new Map<string, { count: number; bytes: number }>();
  for (const { name, bytes } of modules) {
    const kind = isBlobModule(name)
      ? 'prerendered pages and small files of public/'
      : `named ${path.posix.basename(name)}`;
    const { count, bytes: before } = kinds.get(kind) ?? { count: 0, bytes: 0 };
    kinds.set(kind, { count: count + 1, bytes: before + bytes });
  }
  const [first] = [...kinds].toSorted(([, left], [, right]) => right.bytes - left.bytes);
  if (first === undefined || first[1].count === 1) return [];
  const [kind, { count, bytes }] = first;
  return [`${String(count)} of them are ${kind}, ${mib(bytes)} together`];
}

/** What each file and package came to in a Function's code, over all of its bundles. */
export function codeParts({ edge, linked, ...app }: CodeContents): Part[] {
  const parts = new Map<string, number>();
  const add = (name: string, bytes: number): void => {
    parts.set(name, (parts.get(name) ?? 0) + bytes);
  };
  for (const { buildOutput = [], packages = {}, other = [] } of [app, edge ?? {}, linked ?? {}]) {
    for (const { file, bytes } of buildOutput) add(file, bytes);
    for (const { file, bytes } of other) add(file, bytes);
    for (const [name, { bytes }] of Object.entries(packages)) add(name, bytes);
  }
  return [...parts].map(([name, bytes]) => ({ name, bytes }));
}
