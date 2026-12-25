import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { NextAdapter } from 'next';
import { rolldown } from 'rolldown';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { appBundleOptions } from '../src/app-bundle.ts';
import { createAdapter } from '../src/index.ts';
import { bundleLinkedExternals } from '../src/linked-externals.ts';
import { externalizeMcpServer } from '../src/mcp-server.ts';
import { WasmCollector } from '../src/wasm.ts';

type ModifyConfig = NonNullable<NextAdapter['modifyConfig']>;
type Context = Parameters<ModifyConfig>[1];

const BUILD = { phase: 'phase-production-build', projectDir: '/project' } as Context;

const MCP_SERVER = '@modelcontextprotocol/server';

describe('externalizeMcpServer', () => {
  it('leaves the MCP server out of the server chunks', () => {
    const config: {
      serverExternalPackages?: string[];
      transpilePackages?: string[];
    } = {};
    externalizeMcpServer(config);

    expect(config.serverExternalPackages).toStrictEqual([MCP_SERVER]);

    const own = { serverExternalPackages: ['sharp'] };
    externalizeMcpServer(own);

    expect(own.serverExternalPackages).toStrictEqual(['sharp', MCP_SERVER]);

    // Said once, whoever said it first; never against the project's own transpiling of it.
    externalizeMcpServer(own);

    expect(own.serverExternalPackages).toStrictEqual(['sharp', MCP_SERVER]);

    const transpiled = { transpilePackages: [MCP_SERVER] };
    externalizeMcpServer(transpiled);

    expect(transpiled).toStrictEqual({ transpilePackages: [MCP_SERVER] });
  });
});

/** Only a Function built for Cloudflare: on Node.js, Ajv's code runs. */
describe('modifyConfig', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['cloudflare', true],
    ['node', false],
  ] as const)('for the %s target, leaves the MCP server out: %s', async (target, left) => {
    vi.stubEnv('UPWIND_BUILD_TARGET', '');
    const config = {
      experimental: {},
      serverExternalPackages: ['sharp'],
    } as Parameters<ModifyConfig>[0];
    await createAdapter({ target }).modifyConfig?.(config, BUILD);

    expect(config.serverExternalPackages.includes(MCP_SERVER)).toBe(left);
    expect(config.serverExternalPackages).toContain('sharp');
  });
});

/** The name Turbopack links the package under in `.next/node_modules`, as a chunk names it. */
const LINKED = `${MCP_SERVER}-0123456789abcdef`;
/** And another package, with a `workerd` export of its own, which is no business of the plugin's. */
const OTHER = 'other-0123456789abcdef';

/** One of the package's files, exporting `value` as `name`: an ES module, or CommonJS. */
function exporting(file: string, name: string, value: string): string {
  return file.endsWith('.mjs')
    ? `export const ${name} = ${JSON.stringify(value)};\n`
    : `exports.${name} = ${JSON.stringify(value)};\n`;
}

/** An export's files under `import` and `require`, as the package declares each of its exports. */
function byKind(build: string) {
  return {
    import: { types: `./dist/${build}.d.mts`, default: `./dist/${build}.mjs` },
    require: { types: `./dist/${build}.d.cts`, default: `./dist/${build}.cjs` },
  };
}

/**
 * A project under `root` with `@modelcontextprotocol/server` 2.4.0 installed as pnpm installs it, in
 * the shape it publishes — its entry, a validator asked for by name, and the shims its entry imports
 * by its own name, each build saying which it is — and `other`, whose `workerd` export is not the
 * one a Function resolves; each linked under `.next/node_modules` as Turbopack links an external.
 */
async function project(root: string): Promise<void> {
  const server = path.join(
    root,
    'node_modules/.pnpm/@modelcontextprotocol+server@2.4.0/node_modules',
    MCP_SERVER,
  );
  const other = path.join(root, 'node_modules/other');
  const files: Record<string, string> = {
    [path.join(server, 'package.json')]: JSON.stringify({
      name: MCP_SERVER,
      version: '2.4.0',
      type: 'module',
      exports: {
        '.': byKind('index'),
        './validators/ajv': byKind('validators/ajv'),
        './_shims': {
          workerd: byKind('shimsWorkerd'),
          browser: byKind('shimsBrowser'),
          node: byKind('shimsNode'),
          default: byKind('shimsNode'),
        },
      },
    }),
    [path.join(server, 'dist/index.mjs')]:
      "import { DefaultJsonSchemaValidator } from '@modelcontextprotocol/server/_shims';\nexport const validator = DefaultJsonSchemaValidator;\n",
    [path.join(server, 'dist/index.cjs')]:
      "const shims = require('@modelcontextprotocol/server/_shims');\nexports.validator = shims.DefaultJsonSchemaValidator;\n",
    [path.join(other, 'package.json')]: JSON.stringify({
      name: 'other',
      exports: { '.': { workerd: './workerd.js', node: './node.js', default: './node.js' } },
    }),
    [path.join(other, 'workerd.js')]: "module.exports = 'the Workers build of other';\n",
    [path.join(other, 'node.js')]: "module.exports = 'the Node.js build of other';\n",
  };
  const builds = [
    ['shimsWorkerd', 'DefaultJsonSchemaValidator', 'the Workers validator'],
    ['shimsBrowser', 'DefaultJsonSchemaValidator', 'the browser validator'],
    ['shimsNode', 'DefaultJsonSchemaValidator', 'Ajv'],
    ['validators/ajv', 'AjvJsonSchemaValidator', 'Ajv asked for by name'],
  ] as const;
  for (const [build, name, value] of builds) {
    for (const [extension, kind] of [
      ['mjs', 'import'],
      ['cjs', 'require'],
    ] as const) {
      const file = path.join(server, 'dist', `${build}.${extension}`);
      files[file] = exporting(file, name, `${value}, by ${kind}`);
    }
  }
  for (const [file, contents] of Object.entries(files)) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, contents);
  }
  const links = path.join(root, '.next', 'node_modules');
  await mkdir(path.join(links, '@modelcontextprotocol'), { recursive: true });
  await mkdir(path.join(root, '.next', 'server', 'chunks'), { recursive: true });
  await symlink(server, path.join(links, LINKED), 'dir');
  await symlink(other, path.join(links, OTHER), 'dir');
}

/** A chunk that requires what Turbopack left out, as a CommonJS chunk's thunk does. */
const REQUIRING = `module.exports = {
  validator: require('${LINKED}').validator,
  ajv: require('${LINKED}/validators/ajv').AjvJsonSchemaValidator,
  other: require('${OTHER}'),
};
`;

/** The same chunk as an ES module, which imports what was left out. */
const IMPORTING = `import { validator } from '${LINKED}';
import { AjvJsonSchemaValidator as ajv } from '${LINKED}/validators/ajv';
import other from '${OTHER}';
export default { validator, ajv, other };
`;

/** What the app bundle makes of a chunk with the code given, as `app.cjs` is bundled. */
async function viaAppBundle(root: string, code: string): Promise<string> {
  const entry = path.join(root, '.next', 'server', 'chunks', 'route.js');
  await writeFile(entry, code);
  const options = appBundleOptions(
    root,
    entry,
    {
      patch: {
        projectDir: root,
        distDir: path.join(root, '.next'),
        chunks: [],
        instrumentation: undefined,
        wasm: [],
      },
      wasm: new WasmCollector(),
    },
    {
      patches: [],
      stubs: [],
      externals: new Set(),
      unresolved: new Set(),
      wasm: [],
      linked: new Set(),
      vmImporters: new Set(),
    },
  );
  await using bundle = await rolldown(options);
  const { output } = await bundle.generate({ format: 'cjs', codeSplitting: false });
  return output[0].code;
}

/** What the Function's linked modules carry for the names a chunk imports. */
async function viaLinkedModules(root: string): Promise<string> {
  const linked = await bundleLinkedExternals({
    projectDir: root,
    files: [],
    distDir: path.join(root, '.next'),
    workDir: path.join(root, 'work'),
    kind: 'app',
    ids: [LINKED, `${LINKED}/validators/ajv`, OTHER],
    wasm: new WasmCollector(),
  });
  if (linked === undefined) throw new Error('nothing linked');

  expect(linked.trace.unresolved).toStrictEqual([]);

  const modules = await Promise.all(linked.modules.map(({ file }) => readFile(file, 'utf8')));
  return modules.join('\n');
}

describe('mcpServerPlugin', () => {
  const roots: string[] = [];

  afterEach(async () => {
    for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
  });

  it.each([
    ['the app bundle', 'require', (root: string) => viaAppBundle(root, REQUIRING)],
    ['the app bundle', 'import', (root: string) => viaAppBundle(root, IMPORTING)],
    ['the linked modules', 'import', viaLinkedModules],
  ] as const)(
    "resolves the package's shims to the Workers validator, through %s by %s",
    async (_pipeline, kind, bundled) => {
      const root = await mkdtemp(path.join(tmpdir(), 'upwind-mcp-server-'));
      roots.push(root);
      await project(root);
      const code = await bundled(root);

      expect(code).toContain(`the Workers validator, by ${kind}`);
      expect(code).not.toContain('Ajv, by');
      expect(code).not.toContain('the browser validator');
      // What else the package exports, and every other package, resolves as it did.
      expect(code).toContain(`Ajv asked for by name, by ${kind}`);
      expect(code).toContain('the Node.js build of other');
      expect(code).not.toContain('the Workers build of other');
    },
  );
});
