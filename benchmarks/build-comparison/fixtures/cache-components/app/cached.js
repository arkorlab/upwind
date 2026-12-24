import { cacheLife, cacheTag } from 'next/cache';

export const SHELL_TAG = 'bench-shell';
export const RUNTIME_TAG = 'bench-runtime';

// Read while the page is prerendered, so the entry is part of the static shell. Its identifier is
// made once and then served to everybody until `SHELL_TAG` is revalidated.
export async function getShellEntry() {
  'use cache';
  cacheTag(SHELL_TAG);
  cacheLife('max');
  return { createdAt: new Date().toISOString(), id: crypto.randomUUID() };
}

// Read only after the request is known, so the entry is made by the running server rather than by
// the build, and is held in whatever cache the deployment has at run time.
export async function getRuntimeEntry() {
  'use cache';
  cacheTag(RUNTIME_TAG);
  cacheLife('max');
  return { createdAt: new Date().toISOString(), id: crypto.randomUUID() };
}
