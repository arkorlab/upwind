import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuditError } from '../src/dependencies.ts';
import type { BuildFunctionInput } from '../src/function.ts';
import type { NativeLoad } from '../src/native-loads.ts';
import { buildNodeFunction, type NodeBuiltFunction } from '../src/node-function.ts';
import { proveNodeFunction } from '../src/node-proof.ts';
import { buildServerNodeFunction } from '../src/node-server-function.ts';

vi.mock(import('../src/node-proof.ts'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, proveNodeFunction: vi.fn<typeof actual.proveNodeFunction>() };
});
vi.mock(import('../src/node-server-function.ts'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, buildServerNodeFunction: vi.fn<typeof actual.buildServerNodeFunction>() };
});

const LOADS: NativeLoad[] = [
  {
    kind: 'direct',
    importer: '/project/loader.cjs',
    binary: '/project/addon.node',
    owners: ['/blog'],
  },
];

/** What the whole server output is built into, told from any other build by its digest. */
const SERVER_OUTPUT: NodeBuiltFunction = {
  spec: {
    runtime: 'node-container',
    artifact: { sha256: 'a'.repeat(64), byteLength: 1, contentType: 'application/gzip' },
    entrypoint: 'upwind/server.mjs',
    abi: { nodeVersion: '24.22.1', nodeAbi: '137', platform: 'linux', arch: 'x64', libc: 'glibc' },
  },
  dependencies: {
    buildOutput: [],
    packages: {},
    other: [],
    externals: [],
    stubs: [],
    patches: [],
    dynamicRequires: [],
    wasmModules: [],
    modules: [],
    size: { bytes: 1, gzipBytes: 1 },
  },
  sourceMaps: [],
  inputs: [],
};

/** The builder reads only the bundler itself; the rest is for the two it chooses between. */
function input(bundler?: 'webpack'): BuildFunctionInput {
  return { patch: { bundler } } as unknown as BuildFunctionInput;
}

describe('a Node Function and what stops its proofs', () => {
  beforeEach(() => {
    vi.mocked(proveNodeFunction).mockReset();
    vi.mocked(buildServerNodeFunction).mockReset().mockResolvedValue(SERVER_OUTPUT);
  });

  it.each([
    {
      stopped: 'a refusal',
      error: new AuditError('coalesced Pages closure unproved global capture'),
      unproved: 'coalesced Pages closure unproved global capture',
    },
    {
      stopped: 'an error of the proofs themselves',
      error: new RangeError('Maximum call stack size exceeded'),
      unproved: 'Maximum call stack size exceeded',
    },
  ])(
    'carries the whole server output after $stopped, and says why',
    async ({ error, unproved }) => {
      vi.mocked(proveNodeFunction).mockRejectedValue(error);

      await expect(buildNodeFunction(input(), LOADS)).resolves.toStrictEqual({
        ...SERVER_OUTPUT,
        carries: 'server',
        unproved: expect.stringContaining(unproved) as string,
      });
    },
  );

  it('reports what refuses the server output, not what stopped the proofs', async () => {
    vi.mocked(proveNodeFunction).mockRejectedValue(new AuditError('a page reads the clock'));
    vi.mocked(buildServerNodeFunction).mockRejectedValue(
      new AuditError('A native Function cannot load cloudflare:workers'),
    );

    await expect(buildNodeFunction(input(), LOADS)).rejects.toThrow('cloudflare:workers');
  });

  it('does not run the proofs for a Function that is to carry the server output', async () => {
    await expect(buildNodeFunction(input(), LOADS, 'server')).resolves.toStrictEqual({
      ...SERVER_OUTPUT,
      carries: 'server',
    });
    expect(proveNodeFunction).not.toHaveBeenCalled();
  });

  it.each([
    { what: 'no native load', loads: [], bundler: undefined, refusal: 'owned native load' },
    { what: 'a webpack build', loads: LOADS, bundler: 'webpack' as const, refusal: 'Webpack' },
  ])('refuses $what before either', async ({ loads, bundler, refusal }) => {
    await expect(buildNodeFunction(input(bundler), loads)).rejects.toThrow(refusal);
    expect([
      ...vi.mocked(proveNodeFunction).mock.calls,
      ...vi.mocked(buildServerNodeFunction).mock.calls,
    ]).toStrictEqual([]);
  });
});
