import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { Argument, Expression, NewExpression } from '@oxc-project/types';
import { Visitor } from 'oxc-parser';

import { parseChunk } from '../chunk-ast.ts';
import { type BuildContext, tracedChunks } from '../collect.ts';
import { wasmModulePaths } from '../patches/wasm-loader-factories.ts';
import { RUST_ROUTE_ENTRY } from './entries.ts';
import { hasTracedWebpackRustAsset } from './webpack-assets.ts';

type CompiledAppRoute = Pick<
  BuildContext['outputs']['appRoutes'][number],
  'runtime' | 'sourcePage' | 'filePath' | 'assets'
>;

function field(object: Argument | undefined, key: string): Expression | undefined {
  if (object?.type !== 'ObjectExpression') return undefined;
  for (const property of object.properties) {
    if (property.type !== 'Property' || property.computed) continue;
    const name = property.key;
    if (name.type === 'Identifier' && name.name === key) return property.value;
    if (name.type === 'Literal' && name.value === key) return property.value;
  }
  return undefined;
}

function text(value: Expression | undefined): string | undefined {
  if (value?.type === 'Literal' && typeof value.value === 'string') return value.value;
  return undefined;
}

/** Next's compiled App Route template records its original file as well as the normalized
 * App Router page. A shared chunk can contain definitions for more than one output. */
function rustModulePage(node: NewExpression): string | undefined {
  const { callee } = node;
  const constructor = callee.type === 'MemberExpression' ? callee.property : callee;
  if (constructor.type !== 'Identifier' || constructor.name !== 'AppRouteRouteModule') return;
  const options = node.arguments[0];
  const source = text(field(options, 'resolvedPagePath'));
  if (source?.replaceAll('\\', '/').endsWith(`/${RUST_ROUTE_ENTRY}`) !== true) return;
  const definition = field(options, 'definition');
  if (text(field(definition, 'filename')) !== path.parse(RUST_ROUTE_ENTRY).name) return;
  return text(field(definition, 'page'));
}

interface CompiledChunk {
  readonly file: string;
  readonly pages: ReadonlySet<string>;
  wasm: ReadonlySet<string> | undefined;
}

async function readChunk(file: string, turbopack: boolean): Promise<CompiledChunk> {
  const code = await readFile(file, 'utf8');
  const pages = new Set<string>();
  const hasWasm = turbopack && code.includes('server/chunks/') && code.includes('.wasm');
  if (!code.includes(RUST_ROUTE_ENTRY))
    return { file, pages, wasm: hasWasm ? undefined : new Set() };
  const program = parseChunk(code);
  new Visitor({
    // ESTree visitor keys are the parser’s node type names.
    // eslint-disable-next-line @typescript-eslint/naming-convention
    NewExpression(node) {
      const page = rustModulePage(node);
      if (page !== undefined) pages.add(page);
    },
  }).visit(program);
  return { file, pages, wasm: hasWasm ? wasmModulePaths(program) : new Set() };
}

async function assertTracedTurbopackWasm(
  distDir: string,
  route: CompiledAppRoute,
  chunks: readonly CompiledChunk[],
): Promise<void> {
  const traced = new Set(Object.values(route.assets));
  let hasModule = false;
  for (const chunk of chunks) {
    // Ordinary JS routes can import Wasm too. Only inspect its factories once a Rust
    // wrapper is established, caching the result when multiple routes share the chunk.
    chunk.wasm ??= wasmModulePaths(parseChunk(await readFile(chunk.file, 'utf8')));
    for (const file of chunk.wasm) {
      hasModule = true;
      if (!traced.has(path.join(distDir, file))) {
        throw new Error(
          `@stayingupwind/adapter: missing traced Turbopack Wasm asset ${file} for Rust route ${route.sourcePage}`,
        );
      }
    }
  }
  if (!hasModule) {
    throw new Error(
      `@stayingupwind/adapter: missing Turbopack Wasm module for Rust route ${route.sourcePage}`,
    );
  }
}

async function isCompiledRustRoute(
  route: CompiledAppRoute,
  distDir: string,
  bundler: 'webpack' | 'turbopack',
  chunks: Map<string, CompiledChunk>,
): Promise<boolean> {
  if (bundler === 'webpack' && hasTracedWebpackRustAsset(distDir, route.sourcePage, route.assets)) {
    return true;
  }
  const own: CompiledChunk[] = [];
  const files = new Set([route.filePath, ...tracedChunks(route.assets)]);
  for (const file of files) {
    let chunk = chunks.get(file);
    if (chunk === undefined) {
      chunk = await readChunk(file, bundler === 'turbopack');
      chunks.set(file, chunk);
    }
    if (bundler === 'webpack' && chunk.pages.has(route.sourcePage)) return true;
    own.push(chunk);
  }
  if (own.every((chunk) => !chunk.pages.has(route.sourcePage))) return false;
  await assertTracedTurbopackWasm(distDir, route, own);
  return true;
}

/** Next’s compiled route definition remains authoritative when tracing excludes its binary or
 * another process changes the checkout. Shared compiled chunks are inspected once per build. */
export async function compiledRustSourcePages(
  distDir: string,
  routes: readonly CompiledAppRoute[],
  bundler: 'webpack' | 'turbopack' | undefined,
): Promise<ReadonlySet<string>> {
  const rust = new Set<string>();
  if (bundler === undefined) return rust;
  const chunks = new Map<string, CompiledChunk>();
  for (const route of routes) {
    if (
      route.runtime === 'nodejs' &&
      (await isCompiledRustRoute(route, distDir, bundler, chunks))
    ) {
      rust.add(route.sourcePage);
    }
  }
  return rust;
}
