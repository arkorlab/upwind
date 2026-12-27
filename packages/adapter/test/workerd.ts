import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { FunctionModuleType } from '@stayingupwind/core/bundle';
import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';

import type { FunctionCode } from '../src/function-code.ts';
import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import { bundleRuntimeModule } from '../src/runtime-bundle.ts';
import { codeModules } from '../src/source-maps.ts';
import { WASM_ENTRY_MODULE, wasmEntrySource } from '../src/wasm.ts';

const ENVIRONMENT = fileURLToPath(new URL('../../runtime/src/environment.ts', import.meta.url));

/** As much of the Function's own entry as there is before it serves: `function.ts` in the runtime. */
function entrySource(edge: boolean): string {
  return `
import 'arkor:wasm';
import ${JSON.stringify(ENVIRONMENT)};
import app from 'arkor:app';
${edge ? "import edge from 'arkor:edge';" : 'const edge = { entries: {} };'}

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const answer = app.entries[pathname]?.().answer ?? edge.entries[pathname]().handler;
    return Response.json(await answer(request));
  },
};
`;
}

const TYPES: Readonly<
  Partial<Record<FunctionModuleType, 'CommonJS' | 'CompiledWasm' | 'Data' | 'ESModule'>>
> = { commonjs: 'CommonJS', data: 'Data', esm: 'ESModule', wasm: 'CompiledWasm' };

/**
 * Runs a Function's code in workerd, where each of its routes answers with what its `answer` does,
 * given the request.
 */
export async function functionInWorkerd(input: {
  readonly code: FunctionCode;
  /** Where the blobs of the code are, and where its entry may be written. */
  readonly outDir: string;
  readonly workDir: string;
}): Promise<Miniflare> {
  const { code, outDir, workDir } = input;
  const entry = path.join(workDir, 'entry.mjs');
  const index = path.join(workDir, 'index.mjs');
  await writeFile(entry, entrySource(code.edge !== undefined));
  await bundleRuntimeModule({
    entry,
    outFile: index,
    moduleName: 'index.mjs',
    kind: 'app',
    name: 'app',
    workflowSdk: false,
    modules: codeModules('app'),
    edge: code.edge !== undefined,
    cacheHostModule: undefined,
  });
  const compiled = code.wasm.map(({ module }) => module);
  const modules = await Promise.all(
    [code.app, code.edge, code.linked, { modules: compiled }, { modules: code.files }]
      .flatMap((bundle) => bundle?.modules ?? [])
      .map(async ({ name, type, blob }) => {
        return {
          type: TYPES[type] ?? 'Data',
          path: `/bundle/${name}`,
          contents: await readFile(path.join(outDir, 'blobs', blob.sha256)),
        };
      }),
  );
  return new Miniflare(
    convertV4MiniflareOptions({
      log: new Log(LogLevel.NONE),
      workers: [
        {
          name: 'function',
          compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
          compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
          modulesRoot: '/bundle',
          modules: [
            {
              type: 'ESModule',
              path: '/bundle/index.mjs',
              contents: await readFile(index, 'utf8'),
            },
            {
              type: 'ESModule',
              path: `/bundle/${WASM_ENTRY_MODULE}`,
              contents: wasmEntrySource(code.wasm),
            },
            ...modules,
          ],
        },
      ],
    }),
  );
}
