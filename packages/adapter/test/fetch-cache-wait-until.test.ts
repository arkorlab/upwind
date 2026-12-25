import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { fetchCacheWaitUntilPatch } from '../src/patches/fetch-cache-wait-until.ts';
import { type PatchContext, PatchError } from '../src/patches/types.ts';

const require = createRequire(import.meta.url);
const NEXT = path.dirname(require.resolve('next/package.json'));
const NEXT_16_4 = path.dirname(require.resolve('next-16-4-5/package.json'));
const HOOK = 'globalThis[Symbol.for("arkor.fetch-cache-write")]??';
const CHUNK = '/workspace/app/.next/server/chunks/[root-of-the-server]__0a1b2c._.js';
const CONTEXT: PatchContext = {
  projectDir: '/workspace/app',
  distDir: '/workspace/app/.next',
  chunks: [],
  instrumentation: undefined,
  wasm: [],
};

/** Next.js's registration as a chunk holds it, minified, of `write`. */
const registered = (write: string): string =>
  `n=\`cache-set-\${c}\`,o=a.pendingRevalidates??={},p=Promise.resolve();return n in o&&(p=o[n]),o[n]=${write}.finally(()=>{delete o[n]})`;
const WRITE = 'p.then(()=>m)';
const REGISTERED = registered(WRITE);
const WARNING = 'console.warn("Failed to set fetch cache",a,b)';
/** What an application writes to ask an origin once however many ask it, and a key of its own. */
const DEDUPED = [
  'function d(a,b){let c=e[a]??Promise.resolve();return e[a]=c.then(()=>b).finally(()=>{delete e[a]})}',
  // eslint-disable-next-line no-template-curly-in-string -- as above
  'let f=a=>g(`cache-set-${a}`);',
];

/** A chunk that holds Next.js's module between two copies of the application's own. */
const shared = (registration: string): string =>
  [...DEDUPED, registration, WARNING, ...DEDUPED].join(';');

/** What a chunk with a copy of Next.js's `patch-fetch` in it says around the registration. */
function copyWith(registration: string): string {
  return `const k=\`cache-set-\${e}\`;${registration}(()=>{});console.warn("Failed to set fetch cache",i);`;
}

function apply(source: string, file = CHUNK) {
  return fetchCacheWaitUntilPatch.apply(source, file, CONTEXT);
}

describe('the write of a fetch cache entry, handed to its request', () => {
  it.each([
    ['server/lib/patch-fetch.js', NEXT],
    ['esm/server/lib/patch-fetch.js', NEXT],
    ['compiled/next-server/app-route.runtime.prod.js', NEXT],
    ['compiled/next-server/app-route-turbo.runtime.prod.js', NEXT],
    ['server/lib/patch-fetch.js', NEXT_16_4],
    ['compiled/next-server/app-route.runtime.prod.js', NEXT_16_4],
  ])('is in %s once', (relative, root) => {
    const file = path.join(root, 'dist', relative);
    const source = readFileSync(file, 'utf8');
    const { contents, edits } = apply(source, file);

    expect(fetchCacheWaitUntilPatch.marker?.(source)).toBe(true);
    expect(edits).toBe(1);
    expect(contents.split(HOOK)).toHaveLength(2);
  });

  it('is told from the application’s own promises, which share a chunk with Next.js’s', () => {
    const { contents, edits } = apply(shared(REGISTERED));

    expect(edits).toBe(1);
    expect(contents).toBe(shared(registered(`(${HOOK}(w=>w))(${WRITE})`)));
  });

  it('is held in every copy a chunk has of the module', () => {
    expect(apply(`${REGISTERED};${WARNING};${REGISTERED};${WARNING}`).edits).toBe(2);
  });

  it.each([
    ['the write is registered another way', registered('p.finally(()=>m)')],
    ['nothing is registered after the key', REGISTERED.slice(0, REGISTERED.indexOf('.finally('))],
    ['the store has another name', REGISTERED.replace('pendingRevalidates', 'pendingWrites')],
  ])('fails the build where %s', (_, moved) => {
    expect(() => apply(`${moved};${WARNING}`)).toThrow(PatchError);
  });

  it.each([
    [
      'the source',
      'workStore.pendingRevalidates[pendingRevalidateKey] = pendingRevalidatePromise.then(() => cacheSetPromise).finally',
      `workStore.pendingRevalidates[pendingRevalidateKey]=(${HOOK}(w=>w))(pendingRevalidatePromise.then(() => cacheSetPromise)).finally`,
    ],
    [
      'a minified chunk',
      't.pendingRevalidates[$k]=a$.then(()=>s).finally',
      `t.pendingRevalidates[$k]=(${HOOK}(w=>w))(a$.then(()=>s)).finally`,
    ],
  ])('is handed to the runtime as %s registers it', (_, registration, handed) => {
    const { contents, edits } = apply(copyWith(registration));

    expect(contents).toBe(copyWith(handed));
    expect(edits).toBe(1);
  });

  it('is found past the longest text an application put in the same chunk', () => {
    // A table, a key or a file as hexadecimal digits: one name, as far as a pattern can tell, which
    // took the square of its length to read: a route with 120,000 of them took 107 s to build, and takes 4.
    const digits = `const file="${'0123456789abcdef'.repeat(6000)}";`;

    const { contents, edits } = apply(`${digits}${REGISTERED};${WARNING}`);

    expect(edits).toBe(1);
    expect(contents.startsWith(digits)).toBe(true);
  });
});
