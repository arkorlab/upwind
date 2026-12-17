import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import path from 'node:path';

import { rolldown, type OutputChunk } from 'rolldown';
import { describe, expect, it } from 'vitest';

import { dynamicNodeClosureRefusal } from '../src/node-closure-proof.ts';
import {
  nodeNextErrorInspectSites,
  qualifyNodeNextErrorInspect,
  type NodeNextErrorInspectProof,
} from '../src/node-next-error-inspect-proof.ts';

const require = createRequire(import.meta.url);
const RELATIVE = 'dist/server/node-environment-extensions/error-inspect.js';
const ROOTS = {
  '16.4.6': path.dirname(require.resolve('next-16-4-6/package.json')),
  '16.5.0': path.dirname(require.resolve('next-16-5-0/package.json')),
  '16.5.1': path.dirname(require.resolve('next-16-5-1/package.json')),
  '16.5.2': path.dirname(require.resolve('next-16-5-2/package.json')),
  '16.5.3': path.dirname(require.resolve('next-16-5-3/package.json')),
} as const;
const REVIEWED = '3f3135f682062b38d0be4066dd85f1f7734588db6bd775019222e30a097ff3e4';
const ESCAPE = 'an unproved Node Module namespace escape';
const LOADER = 'an unproved Node module loader or code compiler';
const ENTRY = '\0error-inspect-entry';

function fileOf(release: keyof typeof ROOTS): string {
  return realpathSync(path.join(ROOTS[release], RELATIVE));
}
function digest(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

/** The module as the original Node graph renders it: required, never an entry, and unminified. */
async function rendered(file: string): Promise<string> {
  await using bundle = await rolldown({
    input: ENTRY,
    platform: 'node',
    treeshake: { annotations: false, commonjs: false },
    resolve: { conditionNames: ['node', 'default'] },
    plugins: [
      {
        name: 'error-inspect-entry',
        resolveId: (specifier) => (specifier === ENTRY ? ENTRY : null),
        load: (id) => (id === ENTRY ? `require(${JSON.stringify(file)});` : null),
      },
    ],
    external: (specifier, importer) => isBuiltin(specifier) || importer === file,
    transform: {
      define: { 'process.env.NODE_ENV': '"production"', 'process.env.NEXT_RUNTIME': '"nodejs"' },
    },
  });
  const { output } = await bundle.generate({
    format: 'cjs',
    codeSplitting: false,
    minify: {
      compress: { treeshake: { annotations: false } },
      mangle: false,
      codegen: { removeWhitespace: true },
    },
    comments: { legal: false },
  });
  const chunk = output.find((item): item is OutputChunk => item.type === 'chunk');
  const code = chunk?.modules[file]?.code;
  if (code === undefined || code === null) throw new Error(`Rolldown retained no ${file}`);
  return code;
}

function qualify(
  file: string,
  code: string | undefined,
  sha256 = REVIEWED,
  retained = true,
): NodeNextErrorInspectProof | undefined {
  return qualifyNodeNextErrorInspect({
    graph: {
      sources: new Map([[file, { file, sha256 }]]),
      retained: new Set(retained ? [file] : []),
      rendered: new Map(code === undefined ? [] : [[file, code]]),
    },
  });
}
function refusal(file: string, code: string, proof?: NodeNextErrorInspectProof) {
  return dynamicNodeClosureRefusal(file, code, undefined, { nextErrorInspect: proof });
}

describe("error inspection in Next.js 16.5.0, which reads Node's namespaces through SWC interop", () => {
  const file = fileOf('16.5.0');

  it.each(['16.5.0', '16.5.1', '16.5.2', '16.5.3'] as const)(
    'reads the reviewed bytes in the installed %s',
    (release) => {
      const metadata: unknown = JSON.parse(
        readFileSync(path.join(ROOTS[release], 'package.json'), 'utf8'),
      );

      // 16.5.1 to 16.5.3 publish 16.5.0's file, so the same proof covers all four.
      expect(metadata).toMatchObject({ name: 'next', version: release });
      expect(digest(fileOf(release))).toBe(REVIEWED);
    },
  );

  it('refuses the rendered file without the proof, and proves it with the proof', async () => {
    const code = await rendered(file);

    expect(code).toContain('_interop_require_wildcard(require("module"))');
    expect(refusal(file, code)).toBe(ESCAPE);
    expect(refusal(file, code, qualify(file, code))).toBeUndefined();
  });

  it('keeps every use of the namespace the helper returns tracked', async () => {
    const code = await rendered(file);
    const proof = qualify(file, code);
    const end = code.lastIndexOf('}));');
    const withTail = (tail: string) => `${code.slice(0, end)}${tail}${code.slice(end)}`;

    for (const [tail, expected] of [
      ['exports.loader=_module;', ESCAPE],
      ['globalThis.use(_module);', ESCAPE],
      ['exports.load=p=>_module._load(p);', LOADER],
      ['exports.load=p=>_module.default._load(p);', LOADER],
      ['exports.load=p=>_module.createRequire(__filename)(p);', LOADER],
      ['const {_resolveFilename}=_module;exports.resolve=_resolveFilename;', LOADER],
      ['const {...rest}=_module;exports.rest=rest;', LOADER],
      ['exports.load=p=>_process.dlopen(module,p);', LOADER],
      ['exports.load=()=>_process.getBuiltinModule("module");', LOADER],
    ] as const) {
      const changed = withTail(tail);

      expect([tail, refusal(file, changed, qualify(file, changed))]).toStrictEqual([
        tail,
        expected,
      ]);
    }
    const metadata = withTail('exports.names=_module.builtinModules;');

    expect(refusal(file, metadata, qualify(file, metadata))).toBeUndefined();
    // A proof is bound to the rendered program it qualified, never to another.
    expect(() => refusal(file, metadata, proof)).toThrow('changed original audit program');
  });

  it('leaves 16.4.6, whose file imports no namespace, to the ordinary proof', async () => {
    const older = fileOf('16.4.6');
    const code = await rendered(older);

    expect(qualify(older, code, digest(older))).toBeUndefined();
    expect(refusal(older, code)).toBeUndefined();
  });
});

describe('fixed Next error inspection proof boundaries', () => {
  const file =
    '/project/node_modules/next/dist/server/node-environment-extensions/error-inspect.js';
  const helper =
    'function _getRequireWildcardCache(n){return null}function _interop_require_wildcard(o,n){return o}';
  const code = `${helper}const _module=_interop_require_wildcard(require("module"));const _process=_interop_require_wildcard(require("process"));exports.on=_module.getSourceMapsSupport().enabled||_process.execArgv.includes("--enable-source-maps");`;

  it('grants nothing without a proof or any program access', () => {
    const program = new Proxy(
      {},
      {
        get: () => {
          throw new Error('unexpected program access');
        },
      },
    );

    expect(nodeNextErrorInspectSites(undefined, file, 'unused', program).size).toBe(0);
    expect(refusal(file, code)).toBe(ESCAPE);
  });

  it.each([{}, true, { interop: new Set() }])('rejects copied proof data %#', (value) => {
    const proof = value as NodeNextErrorInspectProof;

    expect(() => nodeNextErrorInspectSites(proof, file, code, {})).toThrow(
      'copied or missing proof',
    );
    expect(() => refusal(file, code, proof)).toThrow('copied or missing proof');
  });

  it.each([
    ['an unretained source', file, REVIEWED, false],
    ['other bytes', file, 'f'.repeat(64), true],
    ["another package's file", file.replace('/next/', '/not-next/'), REVIEWED, true],
    [
      'a file outside a package directory',
      file.replace('/node_modules/', '/vendor/'),
      REVIEWED,
      true,
    ],
    ['another file', file.replace('error-inspect', 'console-exit'), REVIEWED, true],
  ] as const)('leaves %s to the ordinary proof', (_title, source, sha256, retained) => {
    expect(qualify(source, code, sha256, retained)).toBeUndefined();
  });

  it('proves the reviewed shape and binds the proof to its own program', () => {
    const proof = qualify(file, code);

    expect(proof).toBeDefined();
    expect(refusal(file, code, proof)).toBeUndefined();
    expect(() => refusal(file, `${code}exports.loader=_module;`, proof)).toThrow(
      'changed original audit program',
    );
    expect(refusal('/project/other.js', code, proof)).toBe(ESCAPE);
  });

  it.each([
    ['no rendered source', undefined, 'missing rendered source'],
    ['a third namespace', `${code}_interop_require_wildcard(require("vm"));`, 'interop'],
    ['a namespace swap', code.replace('require("process")', 'require("child_process")'), 'interop'],
    [
      'a Node interop flag',
      code.replace('(require("module"))', '(require("module"),true)'),
      'interop',
    ],
    [
      'a computed namespace',
      code.replace('require("module")', 'require(globalThis.name)'),
      'interop',
    ],
    ['a second declaration', `${code}function _interop_require_wildcard(o){return o}`, 'interop'],
    ['the helper as a value', `${code}exports.helper=_interop_require_wildcard;`, 'interop'],
    ['a rebound helper', `${code}_interop_require_wildcard=globalThis.leak;`, 'interop'],
    [
      'a member call',
      code.replace('=_interop_require_wildcard(', '=helpers._interop_require_wildcard('),
      'interop',
    ],
  ])('refuses reviewed bytes rendered with %s', (_title, changed, message) => {
    expect(() => qualify(file, changed)).toThrow(message);
  });

  it('teaches the ordinary proof no interop helper of its own', () => {
    expect(refusal('/project/node_modules/example/index.js', code)).toBe(ESCAPE);
  });
});
