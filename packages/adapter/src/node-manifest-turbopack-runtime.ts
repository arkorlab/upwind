import { createHash } from 'node:crypto';
import path from 'node:path';

import { parseAst } from 'rolldown/parseAst';

import { beneath } from './build-paths.ts';
import { AuditError } from './dependencies.ts';
import { isNode, listOf } from './lexical-scope.ts';
import { identifier, stringOf } from './node-manifest-consumer-ast.ts';

const MAX_RUNTIME_BYTES = 131_072;
const CONFIGURATION_STATEMENTS = 3;
const MAX_CONFIG_STRING_CHARACTERS = 4096;
const REVIEWED_RUNTIME = Symbol('reviewed Next.js Node production runtime');
// Normalized whole-body AST fingerprints from fixed Next.js 16.4.3 /
// 29bbeab09981148ade186e8599ecdede15abc281, 16.4.4 / b175f52b05a5f6c6c39ca72565ea178542be323b
// (which 16.4.5 and 16.4.6 keep) and 16.5.0 / 62f94d4a9a8fc30e79a6295413cfeba462ab75ac (which
// 16.5.1 / 22ab07987c4de8e903097dd651c3a8ee99816a2a, 16.5.2 /
// 48b4194cf6864e85853d656e8f0a12ad090726bc and 16.5.3 /
// 975316f40fa35190800c810527eeeeba42f09310 keep: their runtime crate and snapshots are 16.5.0's
// trees). The primary Node snapshot supplies the body. The exact shared async-module block, the
// same in all three, may be inserted at the one position specified by nodejs_runtime.rs. Parsed
// using pinned Rolldown 1.2.15. 16.4.4's runtime installs no strict factory table: Next.js reverted
// the strict module factory chunks that 16.4.3 emits. 16.5.0 emits them again, and its runtime
// installs a leading strict table as 16.4.3's does. Its other changes are in context methods the
// factory proofs never accept (`f`, now a factory of module contexts) and in chunk loading, which
// an optional `__turbopack_ensure_chunk__` hook may only delay or fail.
const REVIEWED_BODIES: ReadonlyMap<
  string,
  { readonly asyncModules: boolean; readonly strictFactoryTables: boolean }
> = new Map([
  [
    '0ec227e1c5e05e7469cde4e6703b36e121c5f0cf7747b9e24b3320a772d70494',
    { asyncModules: true, strictFactoryTables: true },
  ],
  [
    '3fc93fc7034f45c50cf6a6e4f938300945a6331a1a9cb75e1f3bc6d18ba34e0d',
    { asyncModules: true, strictFactoryTables: false },
  ],
  [
    '5ecdb993b3e5f2dded315e847cd905d4f1893444dab990314b7bf2d3fa32880b',
    { asyncModules: true, strictFactoryTables: false },
  ],
  [
    '9addeb205bf8f7a4e7d17a233e04e2e711562e36c1d6c77746a60dde627397de',
    { asyncModules: true, strictFactoryTables: true },
  ],
  [
    '76ff1b00a4a57f91805a433f0e1c1f72de3425c65477afcd1df55d7babd45675',
    { asyncModules: false, strictFactoryTables: false },
  ],
  [
    '96f05429f0adb8a8ac782a796cda68c5b25b749b0ada1b083f045469b4d82caa',
    { asyncModules: true, strictFactoryTables: true },
  ],
  [
    '940f4e1becca78a27a4773bf7517dd432909ed5db926aedc82857cc0379c82b6',
    { asyncModules: false, strictFactoryTables: true },
  ],
  [
    'bc70d80ec247f42eba92cc0376770310bf96aade6ceeefdcb44bcac0ce51edff',
    { asyncModules: true, strictFactoryTables: true },
  ],
  [
    'dec411f4d13fcbb225934d45a51621a4e1036114faf093db4182adad04d8e465',
    { asyncModules: false, strictFactoryTables: true },
  ],
]);
// The sole optional preamble written by node/entry/runtime.rs when forwarded globals are configured.
// This is inert syntax, never evaluated by the verifier.
const FORWARDED_GLOBALS = `if (typeof require !== 'undefined') {
  try {
    var { workerData } = require('worker_threads');
    if (workerData?.__turbopack_globals__) {
      Object.assign(globalThis, workerData.__turbopack_globals__);
      delete workerData.__turbopack_globals__;
    }
  } catch (_) {}
}`;

export interface NodeManifestTurbopackRuntimeInput {
  readonly source: { readonly code: string; readonly sha256: string };
  /** Canonical physical runtime and the compiler's trusted output/root coordinates. */
  readonly file: string;
  readonly distDir: string;
  readonly rootDir: string;
  readonly assetPrefix?: string | undefined;
}
export interface NodeManifestTurbopackRuntimeProof {
  readonly [REVIEWED_RUNTIME]: true;
  readonly file: string;
  readonly sha256: string;
  readonly runtimeRoot: string;
  readonly rootDir: string;
  readonly assetPrefix: string;
  readonly asyncModules: boolean;
  /** Whether the runtime installs a chunk's leading strict factory table (16.4.3's and 16.5.0's). */
  readonly strictFactoryTables: boolean;
}
function refuse(reason: string): never {
  throw new AuditError(`Unproved Next.js Turbopack runtime ${reason}; refusing native publication`);
}
function digest(bytes: string): string {
  return createHash('sha256').update(bytes).digest('hex');
}
function astShape(value: unknown): string {
  return JSON.stringify(value, (key, item: unknown) =>
    key === 'start' || key === 'end' || key === 'raw' ? undefined : item,
  );
}
function statements(code: string): readonly unknown[] {
  try {
    const program: unknown = parseAst(code);
    if (!isNode(program) || program.type !== 'Program') return refuse('program');
    return listOf(program, 'body');
  } catch (error) {
    if (error instanceof AuditError) throw error;
    return refuse('syntax');
  }
}
function configuration(node: unknown, name: string): string {
  if (!isNode(node) || node.type !== 'VariableDeclaration' || node['kind'] !== 'var')
    return refuse('compiler preamble');
  const declarations = listOf(node, 'declarations');
  const declaration = declarations[0];
  if (
    declarations.length !== 1 ||
    !isNode(declaration) ||
    !identifier(declaration['id']) ||
    declaration['id'].name !== name
  )
    return refuse('compiler preamble binding');
  const initial = declaration['init'];
  if (!isNode(initial) || initial.type !== 'Literal') return refuse('compiler preamble literal');
  const value = stringOf(initial);
  if (value === undefined || value.length > MAX_CONFIG_STRING_CHARACTERS || value.includes('\0'))
    return refuse('compiler preamble value');
  return value;
}
function runtimeBody(body: readonly unknown[]): readonly unknown[] {
  const first = body[0];
  if (isNode(first) && first.type === 'IfStatement') {
    const expected = statements(FORWARDED_GLOBALS)[0];
    if (astShape(first) !== astShape(expected)) return refuse('forwarded globals preamble');
    return body.slice(1);
  }
  return body;
}
function configPaths(
  input: NodeManifestTurbopackRuntimeInput,
  body: readonly unknown[],
): {
  readonly runtimeRoot: string;
  readonly rootDir: string;
  readonly assetPrefix: string;
} {
  if (
    !path.isAbsolute(input.file) ||
    !path.isAbsolute(input.distDir) ||
    !path.isAbsolute(input.rootDir)
  )
    return refuse('physical runtime coordinates');
  const runtimeRoot = path.resolve(input.distDir);
  const rootDir = path.resolve(input.rootDir);
  const publicPath = configuration(body[0], 'RUNTIME_PUBLIC_PATH');
  const relativeRoot = configuration(body[1], 'RELATIVE_ROOT_PATH');
  const assetPrefix = configuration(body[2], 'ASSET_PREFIX');
  const physicalRuntime = path.resolve(input.file);
  const expectedPublicPath = beneath(runtimeRoot, physicalRuntime)?.split(path.sep).join('/');
  if (
    expectedPublicPath === undefined ||
    expectedPublicPath === '' ||
    publicPath !== expectedPublicPath
  )
    return refuse('runtime public path');
  if (relativeRoot !== path.relative(runtimeRoot, rootDir).split(path.sep).join('/'))
    return refuse('compiler root path');
  // Mirror the pinned producer runtime's __filename-based computation, not a path-name heuristic.
  if (
    path.resolve(input.file, path.relative(publicPath, '.')) !== runtimeRoot ||
    path.resolve(runtimeRoot, relativeRoot) !== rootDir
  )
    return refuse('runtime root resolution');
  if (assetPrefix !== (input.assetPrefix ?? '/')) return refuse('asset prefix');
  return { runtimeRoot, rootDir, assetPrefix };
}

/** Seal the complete unmodified production runtime before interpreting any context method. */
export function assertNodeManifestTurbopackRuntime(
  input: NodeManifestTurbopackRuntimeInput,
): NodeManifestTurbopackRuntimeProof {
  if (
    Buffer.byteLength(input.source.code) > MAX_RUNTIME_BYTES ||
    digest(input.source.code) !== input.source.sha256
  )
    refuse('source byte identity or bounds');
  const body = statements(input.source.code);
  const coordinates = configPaths(input, body);
  const normalizedBody = runtimeBody(body.slice(CONFIGURATION_STATEMENTS));
  const fingerprint = digest(astShape(normalizedBody));
  const reviewed = REVIEWED_BODIES.get(fingerprint);
  if (reviewed === undefined) return refuse('changed production context semantics');
  return Object.freeze<NodeManifestTurbopackRuntimeProof>({
    [REVIEWED_RUNTIME]: true,
    file: path.resolve(input.file),
    sha256: input.source.sha256,
    ...coordinates,
    ...reviewed,
  });
}
