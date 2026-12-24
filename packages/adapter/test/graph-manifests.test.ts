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

  /** An application that writes about Next.js, whose text shares a chunk with the singleton. */
  it.each([
    ['beside the singleton', TWO_COPIES, 2],
    ['in a chunk without it', '', 0],
  ])(
    'leaves a string of the application’s that reads like the call as it is, %s',
    (_, own, edits) => {
      const text = 'export const snippet = `é globalThis[Symbol.for("next.server.manifests")]`;';
      const result = graphManifestsPatch.apply(
        `${text}\n${own}`,
        '/workspace/apps/web/.next/server/chunks/route.js',
        CTX,
      );

      expect(result.edits).toBe(edits);
      expect(result.contents).toBe(
        `${text}\n${own.replaceAll('"next.server.manifests"', '"arkor.next.server.manifests.node"')}`,
      );
    },
  );
});
