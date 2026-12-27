import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { afterAll, describe, expect, it } from 'vitest';

import { auditFunction, type FunctionDependencies } from '../src/dependencies.ts';
import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';

/**
 * Built-ins that packages import and Next.js does not: what they ask of each, as an expression over
 * the module, and the answer they go on with.
 */
const ASKED = [
  // `rate-limiter-flexible`, which loads its limiter for a cluster with the rest.
  ['cluster', '[builtin.isPrimary, builtin.isWorker]', [true, false]],
  // `redis`, for the maintenance of its server.
  ['dns/promises', 'typeof builtin.lookup', 'function'],
  // `asap`, in a process that has entered a domain.
  ['domain', 'builtin.active ?? null', null],
  // `execa`.
  ['path/win32', "builtin.join('a', 'b')", String.raw`a\b`],
  // Applications themselves.
  ['stream/consumers', "await builtin.text(new Blob(['text']).stream())", 'text'],
  // `prom-client`, for its default metrics.
  ['v8', 'builtin.getHeapSpaceStatistics()', []],
] as const;

const WORKER = `
${ASKED.map(([name], index) => `import builtin${index} from 'node:${name}';`).join('\n')}

const answers = {
${ASKED.map(([name, asked], index) => `  '/${name}': async (builtin = builtin${index}) => ${asked},`).join('\n')}
};

export default {
  async fetch(request) {
    return Response.json(await answers[new URL(request.url).pathname]());
  },
};
`;

function importing(externals: string[]): FunctionDependencies {
  return {
    buildOutput: [],
    packages: {},
    other: [],
    externals,
    stubs: [],
    patches: [],
    wasmModules: [],
    modules: [],
    size: { bytes: 0, gzipBytes: 0 },
    dynamicRequires: [],
    guardedRequires: [],
  };
}

describe('built-ins that packages import', () => {
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      name: 'allowed-builtins',
      compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
      compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
      modules: [{ type: 'ESModule', path: 'entry.mjs', contents: WORKER }],
      cf: false,
      telemetry: { enabled: false },
      log: new Log(LogLevel.NONE),
    }),
  );

  afterAll(async () => {
    await runtime.dispose();
  });

  it.each(ASKED)('lets a Function import %s, which workerd answers', async (name, _, answer) => {
    expect(() => {
      auditFunction('app', { app: '' }, importing([name, `node:${name}`]));
    }).not.toThrow();

    const response = await runtime.dispatchFetch(`https://builtins.test/${name}`);

    await expect(response.json()).resolves.toStrictEqual(answer);
  });
});

describe('the accelerators `ws` does without', () => {
  const names = ['bufferutil', 'utf-8-validate'];

  it('may be missing from a Function, where the build left their names', () => {
    expect(() => {
      auditFunction('app', { app: '' }, importing(names));
    }).not.toThrow();
  });

  it('are no more than those two: any other package that is not there fails the build', () => {
    expect(() => {
      auditFunction('app', { app: '' }, importing([...names, 'bufferutil/fallback.js']));
    }).toThrow('bufferutil/fallback.js is imported but not known to be provided');
  });
});
