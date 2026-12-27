import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { type DeploymentBundle, type Route, routeSchema } from '@stayingupwind/core/bundle';
import { MIDDLEWARE_ONLY_HEADER, type MiddlewareMatching } from '@stayingupwind/core/paas';
import { GO_PROXY_BINDING } from '@stayingupwind/core/paas/go-proxy';
import * as z from '@stayingupwind/core/schema';

import {
  buildMiddlewareFunction,
  type FunctionsContext,
  type MiddlewareParts,
} from '../app-functions.ts';
import { jsLiteral } from '../codegen.ts';
import { edgeEntryOf, type MiddlewareOutput, tracedChunks, tracedWasm } from '../collect.ts';
import type { BuiltFunction } from '../function.ts';
import type { GoRouteModule } from '../go-route-output.ts';
import type { GoConditionNames } from '../go-routes/compiler.ts';
import { adapterRoot } from '../native/adapter-root.ts';
import { goProxyCandidateMatchers } from './matchers.ts';

const ENTRY_ID = '/_middleware';

type GoProxyModule = GoConditionNames & GoRouteModule;

interface MiddlewarePlacement {
  readonly app: MiddlewareParts;
  readonly middleware: MiddlewareParts;
  readonly guest?: MiddlewareParts;
  readonly candidates?: Route[];
}

/** A relative redirect from the guest must reach Next's middleware protocol, even for POST. */
function forwardSource(): string {
  const bindingModule = fileURLToPath(import.meta.resolve('@stayingupwind/core/paas'));
  return [
    `import { bindingFetch } from ${jsLiteral(bindingModule)};`,
    'export function handler(request) {',
    '  const headers = new Headers(request.headers);',
    `  headers.set(${jsLiteral(MIDDLEWARE_ONLY_HEADER)}, '1');`,
    `  const dispatch = bindingFetch(${jsLiteral(GO_PROXY_BINDING)});`,
    "  if (!dispatch) throw new Error('The private Go Proxy service binding is missing');",
    "  return dispatch(new Request(request, { headers, redirect: 'manual' }));",
    '}',
    '',
  ].join('\n');
}

/** Only the generated JS and the Wasm it imports reach this Worker. The native executable and
 * its trace describe another runtime, including in native-load analysis and split budgeting. */
function goParts(output: MiddlewareOutput, filePath: string, wasmPath?: string): MiddlewareParts {
  return {
    output: { ...output, runtime: 'nodejs', filePath, assets: {}, assetsHashes: {} },
    node: [{ id: ENTRY_ID, filePath }],
    edge: [],
    chunks: [],
    wasm: wasmPath === undefined ? [] : [wasmPath],
  };
}

interface PlacementOptions {
  readonly outDir: string;
  readonly distDir: string;
  readonly bypassToken: string | undefined;
  /** What of the build the edge reads a matcher's path by (`middlewareRuns`), for a Go Proxy's entry. */
  readonly readBy: Omit<MiddlewareMatching, 'middleware'>;
  /** What the application's own Node.js proxy registers the hook through (`proxyRegistration`). */
  readonly registration?: string | undefined;
}

const previewSchema = z.object({ preview: z.object({ previewModeId: z.string() }) });

/** Next appends its on-demand revalidation bypass to every matcher, even one with only a path
 * in proxy.go. The ordinary router can keep that exact test for a path-only deployment. */
function hasUserConditions(rule: Route, bypassToken: string): boolean {
  if ((rule.has?.length ?? 0) > 0) return true;
  const missing = rule.missing ?? [];
  if (missing.length === 0) return false;
  const [only] = missing;
  return !(
    missing.length === 1 &&
    only?.type === 'header' &&
    only.key === 'x-prerender-revalidate' &&
    only.value === bypassToken
  );
}

async function manifestBypass(distDir: string): Promise<string> {
  const text = await readFile(path.join(distDir, 'prerender-manifest.json'), 'utf8');
  return previewSchema.parse(JSON.parse(text)).preview.previewModeId;
}

async function placeGoProxy(
  output: MiddlewareOutput,
  compiled: GoProxyModule,
  matchers: readonly Route[],
  options: PlacementOptions,
): Promise<MiddlewarePlacement> {
  const directory = path.join(options.outDir, 'work', 'go-proxy-entries');
  await mkdir(directory, { recursive: true });
  const delegate = path.join(directory, 'delegate.mjs');
  await writeFile(delegate, forwardSource());
  const bypassToken = options.bypassToken ?? (await manifestBypass(options.distDir));
  const conditional = matchers.some((rule) => hasUserConditions(rule, bypassToken));
  const checked = path.join(directory, 'checked.mjs');
  const runtime = path.join(await adapterRoot(), 'src', 'go-proxy', 'entry.mjs');
  const { conditionHeaders, conditionCookies } = compiled;
  // Without what is undefined of it, which has no form in the generated source.
  const judged = JSON.stringify({ conditionHeaders, conditionCookies, readBy: options.readBy });
  await writeFile(
    checked,
    [
      `import { createGoProxyHandler } from ${jsLiteral(runtime)};`,
      `import { handler as invoke } from ${jsLiteral(conditional ? delegate : compiled.filePath)};`,
      `export const handler = createGoProxyHandler(JSON.parse(${jsLiteral(JSON.stringify(matchers))}), invoke, JSON.parse(${jsLiteral(judged)}));`,
      '',
    ].join('\n'),
  );
  if (conditional) {
    const precheck = goParts(output, checked);
    return {
      candidates: goProxyCandidateMatchers(matchers),
      app: precheck,
      middleware: precheck,
      guest: goParts(output, compiled.filePath, compiled.wasmPath),
    };
  }
  return {
    candidates: [...matchers],
    app: goParts(output, delegate),
    middleware: goParts(output, checked, compiled.wasmPath),
  };
}

export async function middlewarePlacement(
  output: MiddlewareOutput | undefined,
  compiled: GoProxyModule | undefined,
  matchers: readonly Route[],
  options: PlacementOptions,
): Promise<MiddlewarePlacement> {
  if (output?.runtime === 'go') {
    if (compiled === undefined)
      throw new Error('@stayingupwind/adapter: missing compiled Go Proxy');
    // Candidate rules omit conditions from the published routing table. Validate the original
    // rules before embedding their patterns in the Worker that evaluates them.
    return placeGoProxy(output, compiled, z.array(routeSchema).parse(matchers), options);
  }
  const { registration } = options;
  let parts: MiddlewareParts;
  if (output === undefined) {
    parts = { output, node: [], edge: [], chunks: [], wasm: [] };
  } else if (output.runtime === 'edge') {
    parts = { output, node: [], edge: [edgeEntryOf(output, ENTRY_ID)], chunks: [], wasm: [] };
  } else {
    parts = {
      output,
      node: [{ id: ENTRY_ID, filePath: output.filePath, registration }],
      edge: [],
      chunks: tracedChunks(output.assets),
      wasm: tracedWasm(output.assets),
    };
  }
  return { app: parts, middleware: parts };
}

/** Both dedicated Functions read only the middleware manifest head. Only an authored condition
 * needs a separate guest, since its middleware Function must answer misses without loading Wasm. */
export async function buildPlacedMiddleware(
  context: FunctionsContext,
  manifestJson: string,
  placement: MiddlewarePlacement,
): Promise<{
  middleware: BuiltFunction | undefined;
  guestFunction: Pick<DeploymentBundle['functions'], 'goProxy'>;
  guestDependencies: { goProxy?: BuiltFunction['dependencies'] };
  sourceMaps: BuiltFunction['sourceMaps'];
}> {
  const middleware = await buildMiddlewareFunction(context, manifestJson, placement.middleware);
  const guest =
    placement.guest === undefined
      ? undefined
      : await buildMiddlewareFunction(context, manifestJson, placement.guest, 'goProxy');
  return {
    middleware,
    guestFunction: guest === undefined ? {} : { goProxy: guest.spec },
    guestDependencies: guest === undefined ? {} : { goProxy: guest.dependencies },
    sourceMaps: [...(middleware?.sourceMaps ?? []), ...(guest?.sourceMaps ?? [])],
  };
}

export function middlewareFields(
  output: MiddlewareOutput | undefined,
  original: Route[],
  placement: MiddlewarePlacement,
): Pick<DeploymentBundle, 'middleware'> {
  if (output === undefined) return {};
  const matchers = placement.candidates ?? original;
  return { middleware: { matchers, ...(output.runtime === 'go' && { runtime: 'go' as const }) } };
}
