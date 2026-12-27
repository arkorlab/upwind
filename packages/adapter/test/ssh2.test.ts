import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import type { NextAdapter } from 'next';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { BlobStore } from '../src/blobs.ts';
import { jsLiteral } from '../src/codegen.ts';
import { type FunctionCode, functionCode } from '../src/function-code.ts';
import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import { createAdapter } from '../src/index.ts';
import { selectNodeNativeLoads } from '../src/node-proof.ts';
import { bundleRuntimeModule } from '../src/runtime-bundle.ts';
import { codeModules } from '../src/source-maps.ts';
import { externalizeSsh2 } from '../src/ssh2.ts';
import { WasmCollector } from '../src/wasm.ts';
import { DIRECTORY, type SshServer, startSshServer } from './ssh-server.ts';

type ModifyConfig = NonNullable<NextAdapter['modifyConfig']>;
type Context = Parameters<ModifyConfig>[1];

const BUILD = { phase: 'phase-production-build', projectDir: '/project' } as Context;

describe('externalizeSsh2', () => {
  it('leaves ssh2 out of the server chunks, but not where the project transpiles it', () => {
    const config: { serverExternalPackages?: string[] } = {};
    externalizeSsh2(config);

    expect(config.serverExternalPackages).toStrictEqual(['ssh2']);

    // Said once, whoever said it first.
    externalizeSsh2(config);

    expect(config.serverExternalPackages).toStrictEqual(['ssh2']);

    const transpiled = { transpilePackages: ['ssh2'] };
    externalizeSsh2(transpiled);

    expect(transpiled).toStrictEqual({ transpilePackages: ['ssh2'] });
  });
});

/** Only a Function built for Cloudflare: on Node.js, ssh2 has the addons its install compiled. */
describe('modifyConfig', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['cloudflare', true],
    ['node', false],
  ] as const)('for the %s target, leaves ssh2 out: %s', async (target, left) => {
    vi.stubEnv('UPWIND_BUILD_TARGET', '');
    const config = {
      experimental: {},
      serverExternalPackages: ['sharp'],
    } as Parameters<ModifyConfig>[0];
    await createAdapter({ target }).modifyConfig?.(config, BUILD);

    expect(config.serverExternalPackages.includes('ssh2')).toBe(left);
    expect(config.serverExternalPackages).toContain('sharp');
  });
});

/** Each release the suite connects with, by the name the adapter's own dependencies give it. */
const RELEASES = { '2.0.0': 'ssh2', '1.17.0': 'ssh2-1' } as const;
type Release = keyof typeof RELEASES;

/** What an install leaves of ssh2's two addons: the binary of either, and `cpu-features` itself. */
interface Addons {
  readonly sshcrypto: boolean;
  readonly cpuFeatures: 'compiled' | 'installed' | 'omitted';
  /** Whether the application traces the addon of another package, as one that uses sharp does. */
  readonly another?: true;
}
const COMPILED: Addons = { sshcrypto: true, cpuFeatures: 'compiled' };

const SSHCRYPTO = 'node_modules/ssh2/lib/protocol/crypto/build/Release/sshcrypto.node';
const CPU_FEATURES = 'node_modules/cpu-features/build/Release/cpufeatures.node';
const ANOTHER = 'node_modules/another/build/Release/another.node';
/** The name Turbopack links the package under in `.next/node_modules`, as a chunk names it. */
const LINKED = 'ssh2-0123456789abcdef';

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'upwind-ssh2-'));
  return realpath(directory);
}

async function write(root: string, file: string, contents: string): Promise<string> {
  const full = path.join(root, file);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, contents);
  return full;
}

/** ssh2 as `release` publishes it, installed under `root` with what `addons` says of its addons. */
async function install(root: string, release: Release, addons: Addons): Promise<void> {
  const own = new URL(`../node_modules/${RELEASES[release]}`, import.meta.url);
  const ssh2 = await realpath(fileURLToPath(own));
  const beside = path.dirname(ssh2);
  const packages = path.join(root, 'node_modules');
  for (const [name, source] of [
    ['ssh2', ssh2],
    ['cpu-features', path.join(beside, 'cpu-features')],
  ] as const) {
    if (name === 'cpu-features' && addons.cpuFeatures === 'omitted') continue;
    for (const part of ['package.json', 'lib']) {
      await cp(path.join(source, part), path.join(packages, name, part), { recursive: true });
    }
  }
  for (const name of ['asn1', 'bcrypt-pbkdf']) {
    await symlink(await realpath(path.join(beside, name)), path.join(packages, name), 'dir');
  }
  // Nothing here loads an addon: a Function's code is bundled, and its trace names the file.
  if (addons.sshcrypto) await write(root, SSHCRYPTO, 'an addon');
  if (addons.cpuFeatures === 'compiled') await write(root, CPU_FEATURES, 'an addon');
  if (addons.another === true) {
    await write(root, ANOTHER, 'an addon');
    await write(
      root,
      'node_modules/another/index.js',
      "module.exports = require('./build/Release/another.node');\n",
    );
  }
  await mkdir(path.join(root, '.next/node_modules'), { recursive: true });
  await symlink(path.join(packages, 'ssh2'), path.join(root, '.next/node_modules', LINKED), 'dir');
}

/** What a route that reaches ssh2 traces of the addons: each the install has, and what loads it. */
function traced(root: string): Record<string, string> {
  const files = [
    SSHCRYPTO,
    CPU_FEATURES,
    ANOTHER,
    'node_modules/ssh2/lib/protocol/crypto.js',
    'node_modules/cpu-features/lib/index.js',
    'node_modules/another/index.js',
  ].filter((file) => existsSync(path.join(root, file)));
  return Object.fromEntries(files.map((file) => [file, path.join(root, file)]));
}

/** A route's file under `.next/server`, and the code it is. */
interface Route {
  readonly file: string;
  readonly code: string;
}

/** The app Function of `routes`, each traced to every addon the install has. */
async function functionInput(
  root: string,
  routes: Readonly<Record<string, Route>>,
): Promise<Parameters<typeof functionCode>[0]> {
  const [distDir, outDir] = ['.next', '.arkor'].map((name) => path.join(root, name)) as [
    string,
    string,
  ];
  await write(root, 'package.json', '{"name":"ssh2-fixture"}');
  const entries = await Promise.all(
    Object.entries(routes).map(async ([id, { file, code }]) => {
      return {
        id,
        filePath: await write(root, `.next/server/${file}`, code),
      };
    }),
  );
  const blobStore = new BlobStore(outDir);
  await blobStore.init();
  return {
    kind: 'app',
    projectDir: root,
    outDir,
    patch: { projectDir: root, distDir, chunks: [], instrumentation: undefined, wasm: [] },
    entries,
    edgeEntries: [],
    entryTraces: entries.map(({ id }) => ({ id, assets: traced(root) })),
    wasm: new WasmCollector(),
    manifests: [],
    runtimeManifest: '{}',
    cacheHostModule: undefined,
    blobs: [],
    files: [],
    blobStore,
  };
}

/** The code of that Function, as a Worker's build makes it. */
async function functionOf(
  root: string,
  routes: Readonly<Record<string, Route>>,
): Promise<FunctionCode> {
  const workDir = path.join(root, 'work');
  await mkdir(workDir, { recursive: true });
  return functionCode(await functionInput(root, routes), workDir);
}

/** What each route sends the server, for the command to answer: 380 KB, a dozen packets of them. */
const SENT = "Array.from({ length: 40_000 }, (_, index) => String(index * 7919)).join(' ')";
/**
 * A route that connects as it is asked and answers what came of it: what was agreed on, whether a
 * command answered all it was sent, and what SFTP says the directory is; or why it did not connect.
 */
const CONNECT = `
exports.answer = async ({ refuseHostKey, ...options }) => {
  const loaded = await load();
  const { Client } = loaded.default ?? loaded;
  const client = new Client();
  const agreed = [];
  const ready = new Promise((resolve, reject) => {
    client.on('handshake', ({ cs, sc }) => agreed.push(cs.compress, sc.compress));
    client.on('ready', resolve).on('error', reject);
  });
  client.connect({ ...options, hostVerifier: () => refuseHostKey !== true });
  try {
    await ready;
  } catch (error) {
    return error.message;
  }
  const sent = ${SENT};
  const answered = await new Promise((resolve, reject) => {
    client.exec('cat', (error, channel) => {
      if (error) return reject(error);
      const chunks = [];
      channel.on('data', (chunk) => chunks.push(chunk));
      channel.on('close', () => resolve(Buffer.concat(chunks).toString()));
      channel.end(sent);
    });
  });
  const directory = await new Promise((resolve, reject) => {
    client.sftp((failed, sftp) => {
      if (failed) return reject(failed);
      sftp.realpath('.', (error, name) => (error ? reject(error) : resolve(name)));
    });
  });
  client.end();
  return { agreed, answered: answered === sent, directory };
};
`;

/** How a chunk asks for ssh2: as webpack writes it, and as Turbopack does, required and imported. */
const LOADING: Readonly<Record<string, Route>> = {
  '/webpack': {
    file: 'app/webpack/route.js',
    code: `const load = () => require('ssh2');\n${CONNECT}`,
  },
  '/turbopack': {
    file: 'chunks/turbopack.js',
    code: `const a = { x: (id, thunk) => thunk() };\nconst load = () => a.x("${LINKED}", () => require("${LINKED}"));\n${CONNECT}`,
  },
  '/turbopack-import': {
    file: 'chunks/turbopack-import.js',
    code: `const a = { y: (id) => import(id) };\nconst load = () => a.y("${LINKED}");\n${CONNECT}`,
  },
};

/** What a bundle's record says was rewritten, and of which file. */
function rewritten(root: string, bundle: FunctionCode['app'] | undefined): string[] {
  return (bundle?.trace.patches ?? [])
    .map(({ patch, file, result: { notes } }) =>
      [patch, path.relative(root, file), ...notes].join(': '),
    )
    .toSorted((left, right) => left.localeCompare(right));
}
const REWRITTEN = [
  'ssh2: node_modules/ssh2/lib/protocol/constants.js: without cpu-features',
  'ssh2: node_modules/ssh2/lib/protocol/crypto.js: without sshcrypto.node',
  "ssh2: node_modules/ssh2/lib/protocol/zlib.js: compressing with workerd's zlib",
];

describe('ssh2Plugin', { timeout: 60_000 }, () => {
  let root: string;

  beforeEach(async () => {
    root = await temporaryDirectory();
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  // Every outcome of an install there is, and who leaves it.
  describe.each([
    ['both addons compiled, as npm 11 and Bun leave them', COMPILED],
    [
      'cpu-features alone compiled, as npm 11 leaves 1.17.0 on Node.js 26',
      { sshcrypto: false, cpuFeatures: 'compiled' },
    ],
    [
      'neither addon compiled, as pnpm and npm 12 leave them',
      { sshcrypto: false, cpuFeatures: 'installed' },
    ],
    // The build looks for loads of addons where an application traces one, whoever's it is: it then
    // refused the load of ssh2's, though there was none to load.
    [
      'neither addon compiled, and the addon of another package',
      { sshcrypto: false, cpuFeatures: 'installed', another: true },
    ],
    ['cpu-features left out of the install', { sshcrypto: false, cpuFeatures: 'omitted' }],
  ] as const)('with %s', (_outcome, addons) => {
    it.each(Object.keys(RELEASES) as Release[])(
      'bundles ssh2 %s for a Worker, without either',
      async (release) => {
        await install(root, release, addons);
        const code = await functionOf(root, LOADING);

        // No route of it needs a Container, and nothing of `cpu-features` is in the Function.
        expect(code.native).toStrictEqual([]);
        expect(rewritten(root, code.app)).toStrictEqual(REWRITTEN);
        expect(rewritten(root, code.linked)).toStrictEqual(REWRITTEN);
        expect(
          [code.app, code.linked]
            .flatMap((bundle) => bundle?.trace.inputs ?? [])
            .filter(({ file }) => file.includes('cpu-features')),
        ).toStrictEqual([]);
      },
    );

    // A route goes to a Container for the addon of another package, and takes ssh2 along: published
    // files, which that build reads for itself.
    it.each(Object.keys(RELEASES) as Release[])(
      'asks nothing of a Container for ssh2 %s, beside an addon that a route needs',
      async (release) => {
        await install(root, release, { ...addons, another: true });
        const both = {
          file: 'app/both/route.js',
          code: "exports.answer = () => [require('ssh2'), require('another')];\n",
        };
        const needed = [{ kind: 'direct', binary: path.join(root, ANOTHER) }];
        const input = await functionInput(root, { '/both': both });
        const code = await functionOf(root, { '/both': both });

        expect(code.native).toMatchObject(needed);
        await expect(selectNodeNativeLoads(input)).resolves.toMatchObject({ native: needed });
      },
    );
  });

  /** A route that asks for `name`, as webpack writes it. */
  function asking(route: string, name: string): Route {
    return {
      file: `app/${route}/route.js`,
      code: `exports.answer = () => require(${jsLiteral(name)});\n`,
    };
  }
  const SSH: Readonly<Record<string, Route>> = { '/ssh': asking('ssh', 'ssh2') };
  const REFUSAL =
    'A guarded native load has no proved Worker-safe representation: require("./crypto/build/Release/sshcrypto.node") in';

  /** Change a file of an installed package, which has what is looked for in it. */
  async function edited(file: string, from: string, to: string): Promise<void> {
    const full = path.join(root, 'node_modules', file);
    const source = await readFile(full, 'utf8');

    expect(source).toContain(from);

    await writeFile(
      full,
      source.replace(from, () => to),
    );
  }

  it.each([
    ['a release it does not know', 'ssh2/package.json', '"version": "2.0.0"', '"version": "3.0.0"'],
    ['another package of the same files', 'ssh2/package.json', '"name": "ssh2"', '"name": "ssh3"'],
  ])('refuses the addon of %s', async (_what, file, from, to) => {
    await install(root, '2.0.0', COMPILED);
    await edited(file, from, to);

    await expect(functionOf(root, SSH)).rejects.toThrow(REFUSAL);
  });

  it('refuses a load whose failure ssh2 lets out', async () => {
    await install(root, '2.0.0', COMPILED);
    await edited('ssh2/lib/protocol/crypto.js', '} catch {}', '} catch (error) { throw error; }');

    await expect(functionOf(root, SSH)).rejects.toThrow(REFUSAL);
  });

  it('packages a route for a Container where ssh2 needs its addon', async () => {
    await install(root, '2.0.0', COMPILED);
    await edited(
      'ssh2/lib/protocol/crypto.js',
      "try {\n  binding = require('./crypto/build/Release/sshcrypto.node');",
      "binding = require('./crypto/build/Release/sshcrypto.node');\ntry {",
    );
    const code = await functionOf(root, SSH);

    expect(code.native).toMatchObject([{ kind: 'direct', binary: path.join(root, SSHCRYPTO) }]);
  });

  it('keeps cpu-features for an application that asks for it itself', async () => {
    await install(root, '2.0.0', COMPILED);
    const code = await functionOf(root, { ...SSH, '/cpu': asking('cpu', 'cpu-features') });

    expect(rewritten(root, code.app)).toStrictEqual(REWRITTEN);
    expect(code.native).toMatchObject([
      {
        kind: 'direct',
        importer: path.join(root, 'node_modules/cpu-features/lib/index.js'),
        binary: path.join(root, CPU_FEATURES),
      },
    ]);
  });
});

const ENVIRONMENT = fileURLToPath(new URL('../../runtime/src/environment.ts', import.meta.url));
/** As much of the Function's own entry as there is before it serves: `function.ts` in the runtime. */
const ENTRY = `
import 'arkor:wasm';
import ${jsLiteral(ENVIRONMENT)};
import app from 'arkor:app';

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    return Response.json(await app.entries[pathname]().answer(await request.json()));
  },
};
`;

/** The Function whose code `code` is, in workerd. */
async function inWorkerd(root: string, code: FunctionCode): Promise<Miniflare> {
  const index = path.join(root, 'work', 'index.mjs');
  await bundleRuntimeModule({
    entry: await write(root, 'entry.mjs', ENTRY),
    outFile: index,
    moduleName: 'index.mjs',
    kind: 'app',
    name: 'app',
    workflowSdk: false,
    modules: codeModules('app'),
    edge: false,
    cacheHostModule: undefined,
  });
  const types = { commonjs: 'CommonJS', esm: 'ESModule', wasm: 'CompiledWasm' } as const;
  const modules = await Promise.all(
    [code.app, code.linked, { modules: code.wasm }]
      .flatMap((bundle) => bundle?.modules ?? [])
      .map(async ({ name, type, blob }) => {
        return {
          type: types[type as keyof typeof types],
          path: `/bundle/${name}`,
          contents: await readFile(path.join(root, '.arkor/blobs', blob.sha256)),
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
            ...modules,
          ],
        },
      ],
    }),
  );
}

/**
 * What ssh2's packets are through the class it takes from a zlib stream: read back as they were
 * written, one after another; and what is said of a packet that is not deflated, and of one that
 * inflates to more than 2.0 lets a packet be.
 */
const ZLIB = `
const { deflateSync } = require('node:zlib');
const { ZlibPacketReader, ZlibPacketWriter } = require('ssh2/lib/protocol/zlib.js');
const read = (packet) => {
  try {
    return new ZlibPacketReader().read(packet).length;
  } catch ({ message, errno = null, code = null }) {
    return { message, errno, code };
  }
};
exports.answer = () => {
  const writer = new ZlibPacketWriter({ _cipher: { allocPacket: (length) => Buffer.alloc(length + 5) } });
  const reader = new ZlibPacketReader();
  const packets = ['a packet', 'another packet', 'packet '.repeat(20_000)].map((text) => {
    const packet = writer.finalize(Buffer.from(text), false).subarray(5);
    return [packet.length < 1000, String(reader.read(packet)) === text];
  });
  writer.cleanup();
  reader.cleanup();
  return {
    packets,
    corrupt: read(Buffer.from('not a deflated packet')),
    large: read(deflateSync(Buffer.alloc(1_000_000))),
  };
};
`;

describe.each(Object.keys(RELEASES) as Release[])(
  'ssh2 %s in workerd, installed with both of its addons',
  { timeout: 60_000 },
  (release) => {
    let root: string;
    let server: SshServer;
    let runtime: Miniflare | undefined;

    async function answer(route: string, options: Record<string, unknown>): Promise<unknown> {
      const response = await runtime?.dispatchFetch(`https://app.test${route}`, {
        method: 'POST',
        body: JSON.stringify({ ...server.account, ...options }),
      });
      return response?.json();
    }

    beforeAll(async () => {
      server = await startSshServer();
      root = await temporaryDirectory();
      await install(root, release, COMPILED);
      const zlib = { file: 'app/zlib/route.js', code: ZLIB };
      runtime = await inWorkerd(root, await functionOf(root, { ...LOADING, '/zlib': zlib }));
    });

    afterAll(async () => {
      await runtime?.dispose();
      await server.close();
      await rm(root, { recursive: true, force: true });
    });

    it.each(Object.keys(LOADING))(
      'connects, runs a command and opens SFTP, at %s',
      async (route) => {
        await expect(answer(route, {})).resolves.toStrictEqual({
          agreed: ['none', 'none'],
          answered: true,
          directory: DIRECTORY,
        });
      },
    );

    it('compresses a connection that asks to be', async () => {
      const compress = ['zlib@openssh.com'];

      await expect(answer('/webpack', { algorithms: { compress } })).resolves.toStrictEqual({
        agreed: [...compress, ...compress],
        answered: true,
        directory: DIRECTORY,
      });
    });

    it('makes of a compressed packet what it does on Node.js', async () => {
      const file = path.join(root, '.next/server/app/zlib/route.js');
      const { answer: onNode } = createRequire(file)(file) as { answer: () => unknown };
      const answered = await answer('/zlib', {});

      expect(answered).toStrictEqual(onNode());
      expect(answered).toMatchObject({
        packets: [
          [true, true],
          [true, true],
          [true, true],
        ],
        corrupt: { message: 'incorrect header check', errno: -3, code: 'Z_DATA_ERROR' },
      });
    });

    it('goes no further with a host key it is told to refuse, or a password the server does', async () => {
      await expect(answer('/webpack', { refuseHostKey: true })).resolves.toMatch(
        /verification failed/iu,
      );
      await expect(answer('/webpack', { password: 'another' })).resolves.toBe(
        'All configured authentication methods failed',
      );
    });
  },
);
