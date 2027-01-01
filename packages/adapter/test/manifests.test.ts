import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { compileFunction } from 'node:vm';

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { bundleEdge } from '../src/edge.ts';
import {
  collectManifests,
  evaluateManifestScript,
  type ManifestEvaluation,
  manifestEvaluationOf,
  workerServerFiles,
} from '../src/manifests.ts';
import { loadManifestPatch } from '../src/patches/load-manifest.ts';

describe('required-server-files', () => {
  it('keeps an already filtered manifest and unfamiliar script formats as written', () => {
    expect(workerServerFiles('{"config":{"basePath":"/shop"}}', 'json')).toBeUndefined();
    expect(
      workerServerFiles('self.__SERVER_FILES_MANIFEST=loadConfig()', 'script'),
    ).toBeUndefined();
  });

  it('omits compiler inputs only from the Worker copies of both server manifests', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'upwind-server-files-'));
    onTestFinished(async () => rm(dir, { recursive: true, force: true }));
    const distDir = path.join(dir, 'dist');
    await mkdir(path.join(distDir, 'server'), { recursive: true });
    const json = path.join(distDir, 'required-server-files.json');
    const script = path.join(distDir, 'required-server-files.js');
    const config = {
      basePath: '/shop',
      turbopack: { root: dir, rules: { '*.txt': { loaders: ['compiler-loader'] } } },
      transpilePackages: ['compiler-package'],
    };
    const contents = JSON.stringify({ version: 1, config });
    const source = `self.__SERVER_FILES_MANIFEST=${contents}`;
    await writeFile(json, contents);
    await writeFile(script, source);

    const [manifest] = await collectManifests(dir, distDir, 'deployment', 'compileFunction');

    expect(manifest?.contents).toBe(contents);
    expect(JSON.parse(manifest!.workerContents!)).toStrictEqual({
      version: 1,
      config: { basePath: '/shop', turbopack: { root: dir } },
    });

    for (const nodeContainer of [false, true]) {
      const { outFile } = await bundleEdge({
        kind: 'app',
        nodeContainer,
        projectDir: dir,
        distDir,
        workDir: dir,
        entries: [
          {
            id: '/edge',
            entryKey: 'middleware_edge',
            handlerExport: 'handler',
            files: [script],
            wasm: [],
            inlineAssets: [],
            env: {},
          },
        ],
      });
      const code = await readFile(outFile, 'utf8');

      expect(code).toContain('/shop');
      expect(code.includes('compiler-loader')).toBe(nodeContainer);
      expect(code.includes('compiler-package')).toBe(nodeContainer);
    }

    await expect(readFile(json, 'utf8')).resolves.toBe(contents);
    await expect(readFile(script, 'utf8')).resolves.toBe(source);
  });
});

/**
 * The build evaluates a client reference manifest in place of the Next.js the project installed,
 * so what it ships has to be exactly what that Next.js's own `evalManifest` returns — and the
 * patched loader, handed what was shipped, has to return the same again. Both evaluators are held
 * to it: the installed Next.js, which runs the script as a function's body, and next@16.4.5, a
 * release of the 16.4 line, which runs it in a context of its own.
 */

const require = createRequire(import.meta.url);
const DEPLOYMENT_ID = 'dpl_manifestEvaluation';
const EVALUATOR = 'dist/server/load-manifest.external.js';

interface LoadManifestModule {
  evalManifest(file: string, shouldCache: boolean): Record<string, unknown>;
}

const RELEASES: readonly (readonly [string, ManifestEvaluation])[] = [
  ['next', 'compileFunction'],
  ['next-16-4-5', 'runInNewContext'],
];

/** What Turbopack writes for a page: it assigns into `globalThis.__RSC_MANIFEST` and nothing else. */
const WRITES_GLOBAL =
  'globalThis.__RSC_MANIFEST = globalThis.__RSC_MANIFEST || {};' +
  'globalThis.__RSC_MANIFEST["/page"] = {"clientModules":{"a":{"id":"1","chunks":["c.js"]}}};';

/** What Turbopack writes with `experimental.runtimeServerDeploymentId`: it reads the id as well. */
const READS_DEPLOYMENT_ID = [
  'globalThis.__RSC_MANIFEST = globalThis.__RSC_MANIFEST || {};',
  'globalThis.__RSC_MANIFEST["/page"] = {"clientModules":{"a":{"id":"1","chunks":["static/chunks/a.js"]}}};',
  'for (const key in globalThis.__RSC_MANIFEST["/page"].clientModules) {',
  '  const m = globalThis.__RSC_MANIFEST["/page"].clientModules[key];',
  "  m.chunks = m.chunks.map((c) => c + '?dpl=' + process.env.NEXT_DEPLOYMENT_ID);",
  '}',
].join('\n');

const SCRIPTS = [
  ['writes globalThis.__RSC_MANIFEST', WRITES_GLOBAL],
  ['reads process.env.NEXT_DEPLOYMENT_ID', READS_DEPLOYMENT_ID],
] as const;

const CASES = RELEASES.flatMap(([release, evaluation]) =>
  SCRIPTS.map(([what, script]) => [release, evaluation, what, script] as const),
);

function packageRoot(release: string): string {
  return path.dirname(require.resolve(`${release}/package.json`));
}

/** Next.js's own evaluator, as `next start` runs it for the deployment. */
function nextEvaluates(release: string, file: string): unknown {
  // eslint-disable-next-line security/detect-non-literal-require -- one of the two releases above
  const loader = require(`${release}/${EVALUATOR}`) as LoadManifestModule;
  // Before 16.5 the result lives in the vm's realm; a clone brings it into this one.
  return structuredClone(loader.evalManifest(file, false));
}

/**
 * The release's evaluator as the Function runs it: rewritten by the `load-manifest` patch, and
 * requiring what it requires from where the release has it.
 */
async function patchedLoader(release: string): Promise<LoadManifestModule> {
  const file = path.join(packageRoot(release), EVALUATOR);
  const { contents } = loadManifestPatch.apply(await readFile(file, 'utf8'), file, {
    projectDir: packageRoot(release),
    distDir: path.join(packageRoot(release), '.next'),
    chunks: [],
    instrumentation: undefined,
    wasm: [],
  });
  const module = { exports: {} };
  const load = compileFunction(contents, ['exports', 'require', 'module'], {
    filename: file,
  }) as (exported: unknown, requireFrom: NodeJS.Require, loaded: typeof module) => void;
  load(module.exports, createRequire(file), module);
  return module.exports as LoadManifestModule;
}

describe('evaluateManifestScript', () => {
  let directory: string;

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-manifests-'));
    directory = await realpath(temporary);
    vi.stubEnv('NEXT_DEPLOYMENT_ID', DEPLOYMENT_ID);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(directory, { recursive: true, force: true });
  });

  it.each(RELEASES)('reads off %s that it evaluates with %s', async (release, evaluation) => {
    await mkdir(path.join(directory, 'node_modules'));
    await symlink(packageRoot(release), path.join(directory, 'node_modules', 'next'), 'dir');

    await expect(manifestEvaluationOf(directory)).resolves.toBe(evaluation);
  });

  it.each(CASES)(
    'returns what %s evaluates with %s for a script that %s',
    async (release, evaluation, _what, script) => {
      const file = path.join(directory, 'page_client-reference-manifest.js');
      await writeFile(file, script);
      const shipped = evaluateManifestScript(script, DEPLOYMENT_ID, file, evaluation);

      expect(JSON.parse(shipped)).toStrictEqual(nextEvaluates(release, file));

      // What the Function reads in its place: the patched loader, handed the JSON shipped beside it.
      await writeFile(file.replace(/\.js$/u, '.json'), shipped);
      const read = (await patchedLoader(release)).evalManifest(file, false);

      expect(structuredClone(read)).toStrictEqual(nextEvaluates(release, file));
    },
  );

  it('keeps no process beside the manifest for the function form, and keeps it for the context', () => {
    const manifest = {
      '/page': {
        clientModules: { a: { id: '1', chunks: [`static/chunks/a.js?dpl=${DEPLOYMENT_ID}`] } },
      },
    };

    expect(
      JSON.parse(
        evaluateManifestScript(READS_DEPLOYMENT_ID, DEPLOYMENT_ID, 'm.js', 'compileFunction'),
      ),
    ).toStrictEqual({ __RSC_MANIFEST: manifest });
    expect(
      JSON.parse(
        evaluateManifestScript(READS_DEPLOYMENT_ID, DEPLOYMENT_ID, 'm.js', 'runInNewContext'),
      ),
    ).toStrictEqual({
      process: { env: { NEXT_DEPLOYMENT_ID: DEPLOYMENT_ID } },
      __RSC_MANIFEST: manifest,
    });
  });

  it.each(RELEASES)('refuses for %s a manifest JSON could not carry', (_release, evaluation) => {
    const cases: readonly [string, RegExp][] = [
      ['globalThis.f = function () {};', /\.f is function/u],
      ['globalThis.u = { a: undefined };', /\.u\.a is undefined/u],
      ['globalThis.n = [1, Infinity];', /\.n\[1\] is Infinity/u],
      ['globalThis.d = new Date(0);', /\.d is \[object Date\]/u],
      ['globalThis.c = {}; globalThis.c.self = globalThis.c;', /cycle/u],
      ['', /is empty/u],
    ];
    for (const [script, message] of cases) {
      expect(() => evaluateManifestScript(script, DEPLOYMENT_ID, 'm.js', evaluation)).toThrow(
        message,
      );
    }
  });
});
