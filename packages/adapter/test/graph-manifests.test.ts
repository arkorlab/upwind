import { describe, expect, it } from 'vitest';

import { graphManifestsPatch } from '../src/patches/graph-manifests.ts';
import type { PatchContext } from '../src/patches/types.ts';

const CTX: PatchContext = {
  projectDir: '/workspace/apps/web',
  distDir: '/workspace/apps/web/.next',
  chunks: [],
  instrumentation: undefined,
  wasm: [],
};

/** A route handler's chunk that holds the singleton twice, as Turbopack has merged it. */
const TWO_COPIES = [
  'const a = globalThis[Symbol.for("next.server.manifests")];',
  'const b = globalThis[Symbol.for("next.server.manifests")];',
].join('\n');

describe('graphManifestsPatch', () => {
  it.each([
    ['/', '/workspace/apps/web/.next/server/chunks/route.js'],
    ['\\', String.raw`C:\workspace\apps\web\.next\server\chunks\route.js`],
  ])('rewrites both copies in a build chunk whose path uses %s', (_, file) => {
    const result = graphManifestsPatch.apply(TWO_COPIES, file, CTX);

    expect(result.edits).toBe(2);
    expect(result.contents).not.toContain('Symbol.for("next.server.manifests")');
  });
});
