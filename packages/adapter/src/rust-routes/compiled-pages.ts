import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { Argument, Expression, NewExpression } from '@oxc-project/types';
import { Visitor } from 'oxc-parser';

import { parseChunk } from '../chunk-ast.ts';
import { type BuildContext, tracedChunks } from '../collect.ts';
import { isUnder } from '../fs.ts';
import { RUST_ROUTE_ENTRY, RUST_ROUTES_DIR } from './entries.ts';
import { hasTracedWebpackRustAsset, rustRouteKey } from './webpack-assets.ts';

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

async function readCompiledPages(file: string): Promise<ReadonlySet<string>> {
  const code = await readFile(file, 'utf8');
  const pages = new Set<string>();
  if (!code.includes(RUST_ROUTE_ENTRY)) return pages;
  new Visitor({
    // ESTree visitor keys are the parser’s node type names.
    // eslint-disable-next-line @typescript-eslint/naming-convention
    NewExpression(node) {
      const page = rustModulePage(node);
      if (page !== undefined) pages.add(page);
    },
  }).visit(parseChunk(code));
  return pages;
}

function hasRustCandidate(route: CompiledAppRoute, distDir: string): boolean {
  return Object.values(route.assets).some((file) => {
    if (file.endsWith('.wasm')) return isUnder(distDir, file);
    if (!file.endsWith(`${path.sep}route.mjs`)) return false;
    const generation = path.join(RUST_ROUTES_DIR, rustRouteKey(route.sourcePage));
    return file.includes(`${path.sep}${generation}${path.sep}`);
  });
}

async function hasRustModule(
  route: CompiledAppRoute,
  chunks: Map<string, ReadonlySet<string>>,
): Promise<boolean> {
  for (const file of [route.filePath, ...tracedChunks(route.assets)]) {
    let pages = chunks.get(file);
    if (pages === undefined) {
      pages = await readCompiledPages(file);
      chunks.set(file, pages);
    }
    if (pages.has(route.sourcePage)) return true;
  }
  return false;
}

/** The completed build is authoritative even when a separate dev/config process changed the
 * source checkout. Only routes tracing compiled Wasm or Rust generation inputs need a JS read. */
export async function compiledRustSourcePages(
  distDir: string,
  routes: readonly CompiledAppRoute[],
  bundler: 'webpack' | 'turbopack' | undefined,
): Promise<ReadonlySet<string>> {
  const rust = new Set<string>();
  const chunks = new Map<string, ReadonlySet<string>>();
  for (const route of routes) {
    if (route.runtime !== 'nodejs') continue;
    if (
      bundler === 'webpack' &&
      hasTracedWebpackRustAsset(distDir, route.sourcePage, route.assets)
    ) {
      rust.add(route.sourcePage);
      continue;
    }
    if (!hasRustCandidate(route, distDir)) continue;
    if (await hasRustModule(route, chunks)) rust.add(route.sourcePage);
  }
  return rust;
}
