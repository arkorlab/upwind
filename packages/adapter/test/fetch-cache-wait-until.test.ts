import { describe, expect, it } from 'vitest';

import { fetchCacheWaitUntilPatch } from '../src/patches/fetch-cache-wait-until.ts';
import type { PatchContext } from '../src/patches/types.ts';

const CTX: PatchContext = {
  projectDir: '/workspace/apps/web',
  distDir: '/workspace/apps/web/.next',
  chunks: [],
  instrumentation: undefined,
  wasm: [],
};

const CHUNK = '/workspace/apps/web/.next/server/chunks/route.js';
const HOOK = 'globalThis[Symbol.for("arkor.fetch-cache-write")]??(w=>w)';

/** What a chunk with a copy of Next.js's `patch-fetch` in it says around the registration. */
function copyWith(registration: string): string {
  return `const k=\`cache-set-\${e}\`;${registration}(()=>{});console.warn("Failed to set fetch cache",i);`;
}

describe('fetchCacheWaitUntilPatch', () => {
  it.each([
    [
      'the source',
      'workStore.pendingRevalidates[pendingRevalidateKey] = pendingRevalidatePromise.then(() => cacheSetPromise).finally',
      `workStore.pendingRevalidates[pendingRevalidateKey]=(${HOOK})(pendingRevalidatePromise.then(() => cacheSetPromise)).finally`,
    ],
    [
      'a minified chunk',
      't.pendingRevalidates[$k]=a$.then(()=>s).finally',
      `t.pendingRevalidates[$k]=(${HOOK})(a$.then(()=>s)).finally`,
    ],
  ])('hands the write to the runtime as %s registers it', (_, registration, handed) => {
    const result = fetchCacheWaitUntilPatch.apply(copyWith(registration), CHUNK, CTX);

    expect(result.contents).toBe(copyWith(handed));
    expect(result.edits).toBe(1);
  });

  it('reads past the longest text an application put in the same chunk', () => {
    // A table, a key or a file as hexadecimal digits: one name, as far as a pattern can tell, which
    // took the square of its length to read: a route with 120,000 of them took 107 s to build, and takes 4.
    const digits = `const file="${'0123456789abcdef'.repeat(6000)}";`;
    const copy = copyWith('t.pendingRevalidates[k]=a.then(()=>s).finally');

    const result = fetchCacheWaitUntilPatch.apply(`${digits}${copy}`, CHUNK, CTX);

    expect(result.edits).toBe(1);
    expect(result.contents.startsWith(digits)).toBe(true);
  });
});
