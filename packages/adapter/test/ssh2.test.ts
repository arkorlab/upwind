import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, realpath, symlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Miniflare } from 'miniflare';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { BlobStore } from '../src/blobs.ts';
import { type FunctionCode, functionCode } from '../src/function-code.ts';
import { certainFailures } from '../src/native-packages.ts';
import { selectNodeNativeLoads } from '../src/node-proof.ts';
import { WasmCollector } from '../src/wasm.ts';
import { type Project, projectWith } from './packages.ts';
import { DIRECTORY, type SshServer, startSshServer } from './ssh-server.ts';
import { functionInWorkerd } from './workerd.ts';

/** Each release the suite connects with, by the name the adapter's own dependencies give it. */
const RELEASES = { '2.0.0': 'ssh2', '1.17.0': 'ssh2-1' } as const;
type Release = keyof typeof RELEASES;
const EACH_RELEASE = Object.keys(RELEASES) as Release[];

/** What an install leaves of ssh2's two addons: the binary of either, and `cpu-features` itself. */
interface Addons {
  readonly sshcrypto: boolean;
  readonly cpuFeatures: 'compiled' | 'installed' | 'omitted';
}
const COMPILED: Addons = { sshcrypto: true, cpuFeatures: 'compiled' };

const SSHCRYPTO = 'node_modules/ssh2/lib/protocol/crypto/build/Release/sshcrypto.node';
const CPU_FEATURES = 'node_modules/cpu-features/build/Release/cpufeatures.node';
/** The addon of another package, which has nothing to go on with in its place. */
const ANOTHER = 'node_modules/another/build/Release/another.node';
/** The name Turbopack links the package under in `.next/node_modules`, as a chunk names it. */
const LINKED = 'ssh2-0123456789abcdef';

/** An application with ssh2 as `release` publishes it, and what `addons` says of its addons. */
async function installed(release: Release, addons: Addons): Promise<Project> {
  // Nothing here loads an addon: a Function's code is bundled, and its trace names the file.
  const project = await projectWith({
    'package.json': '{"name":"ssh2-application"}',
    'node_modules/another/index.js': "module.exports = require('./build/Release/another.node');\n",
    [ANOTHER]: 'an addon',
    ...(addons.sshcrypto && { [SSHCRYPTO]: 'an addon' }),
    ...(addons.cpuFeatures === 'compiled' && { [CPU_FEATURES]: 'an addon' }),
  });
  const own = new URL(`../node_modules/${RELEASES[release]}`, import.meta.url);
  // pnpm has what a package depends on beside it.
  const from = path.dirname(await realpath(fileURLToPath(own)));
  const to = path.join(project.root, 'node_modules');
  for (const name of ['ssh2', 'cpu-features']) {
    if (name === 'cpu-features' && addons.cpuFeatures === 'omitted') continue;
    for (const part of ['package.json', 'lib']) {
      await cp(path.join(from, name, part), path.join(to, name, part), { recursive: true });
    }
  }
  for (const name of ['asn1', 'bcrypt-pbkdf']) {
    await symlink(await realpath(path.join(from, name)), path.join(to, name), 'dir');
  }
  await project.link({ [`.next/node_modules/${LINKED}`]: 'node_modules/ssh2' });
  return project;
}

/** A route's file under `.next/server`, and the code it is. */
interface Route {
  readonly file: string;
  readonly code: string;
}
type Routes = Readonly<Record<string, Route>>;

/** The app Function of `routes`, each with every addon the install has in its trace. */
async function functionInput(
  project: Project,
  routes: Routes,
): Promise<Parameters<typeof functionCode>[0]> {
  const { root } = project;
  const [distDir, outDir] = [path.join(root, '.next'), path.join(root, '.arkor')];
  await project.write(
    Object.fromEntries(
      Object.values(routes).map(({ file, code }) => [`.next/server/${file}`, code]),
    ),
  );
  const traced = [
    SSHCRYPTO,
    CPU_FEATURES,
    ANOTHER,
    'node_modules/ssh2/lib/protocol/crypto.js',
    'node_modules/cpu-features/lib/index.js',
    'node_modules/another/index.js',
  ].filter((file) => existsSync(path.join(root, file)));
  const assets = Object.fromEntries(traced.map((file) => [file, path.join(root, file)]));
  const blobStore = new BlobStore(outDir);
  await blobStore.init();
  return {
    kind: 'app',
    projectDir: root,
    outDir,
    patch: { projectDir: root, distDir, chunks: [], instrumentation: undefined, wasm: [] },
    entries: Object.entries(routes).map(([id, { file }]) => {
      const filePath = path.join(distDir, 'server', file);
      return { id, filePath };
    }),
    edgeEntries: [],
    entryTraces: Object.keys(routes).map((id) => ({ id, assets })),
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
async function functionOf(project: Project, routes: Routes): Promise<FunctionCode> {
  const workDir = path.join(project.root, 'work');
  await mkdir(workDir, { recursive: true });
  return functionCode(await functionInput(project, routes), workDir);
}

/** What each route sends the server, for the command to answer: 380 KB, a dozen packets of them. */
const SENT = "Array.from({ length: 40_000 }, (_, index) => String(index * 7919)).join(' ')";
/**
 * A route that connects as it is asked and answers what came of it: what was agreed on, whether a
 * command answered all it was sent, and what SFTP says the directory is; or why it did not connect.
 */
const CONNECT = `
exports.answer = async (request) => {
  const { refuseHostKey, ...options } = await request.json();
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
const LOADING: Routes = {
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

/** A route that asks for `name`, as webpack writes it. */
function asking(name: string): Routes {
  return {
    [`/${name}`]: {
      file: `app/${name}/route.js`,
      code: `exports.answer = () => require('${name}');\n`,
    },
  };
}

/** The packages a build stops for, each a certain failure of some route. */
function refused(code: FunctionCode): string[] {
  return certainFailures(code.native).map(({ name }) => name);
}

/** The addons the code of a Function may come to load, by the modules that would. */
function loadersIn(root: string, { native }: FunctionCode): string[] {
  return [...native.sites.values()].flat().map(({ importer }) => path.relative(root, importer));
}

describe('the native addons of ssh2', { timeout: 60_000 }, () => {
  let project: Project | undefined;

  afterEach(async () => {
    await project?.[Symbol.asyncDispose]();
  });

  // Every outcome of an install there is, and who leaves it.
  describe.each<[string, Addons]>([
    ['both compiled, as npm 11 and Bun leave them', COMPILED],
    [
      'that of cpu-features alone compiled, as npm 11 leaves 1.17.0 on Node.js 26',
      { sshcrypto: false, cpuFeatures: 'compiled' },
    ],
    [
      'neither compiled, as pnpm and npm 12 leave them',
      { sshcrypto: false, cpuFeatures: 'installed' },
    ],
    ['cpu-features left out of the install', { sshcrypto: false, cpuFeatures: 'omitted' }],
  ])('with %s', (_outcome, addons) => {
    it.each(EACH_RELEASE)('are not in a Function that has ssh2 %s', async (release) => {
      project = await installed(release, addons);
      const code = await functionOf(project, LOADING);

      expect(code.native.packages).toStrictEqual([]);
      expect(loadersIn(project.root, code)).toStrictEqual([]);
      expect(
        [code.app, code.linked]
          .flatMap((bundle) => bundle?.trace.inputs ?? [])
          .filter(({ file }) => file.includes('cpu-features')),
      ).toStrictEqual([]);
    });

    // A route goes to a Container for the addon of another package, and takes ssh2 along: published
    // files, which that build reads for itself.
    it.each(EACH_RELEASE)(
      'are nothing a Container has to have for ssh2 %s, beside one that a route needs',
      async (release) => {
        project = await installed(release, addons);
        const both: Routes = {
          '/both': {
            file: 'app/both/route.js',
            code: "exports.answer = () => [require('ssh2'), require('another')];\n",
          },
        };
        const code = await functionOf(project, both);
        const analysis = await selectNodeNativeLoads(await functionInput(project, both));

        expect(loadersIn(project.root, code)).toStrictEqual(['node_modules/another/index.js']);
        expect(analysis.native).toMatchObject([
          { kind: 'direct', binary: path.join(project.root, ANOTHER) },
        ]);
      },
    );
  });

  it.each([
    ['whose failure ssh2 lets out', '} catch {}', '} catch (error) { throw error; }'],
    [
      'that ssh2 cannot do without',
      "try {\n  binding = require('./crypto/build/Release/sshcrypto.node');",
      "binding = require('./crypto/build/Release/sshcrypto.node');\ntry {",
    ],
  ])('stop the build where there is a load %s', async (_what, from, to) => {
    project = await installed('2.0.0', COMPILED);
    const file = 'node_modules/ssh2/lib/protocol/crypto.js';
    const source = await readFile(path.join(project.root, file), 'utf8');
    await project.write({ [file]: source.replace(from, () => to) });
    const code = await functionOf(project, asking('ssh2'));

    expect(source).toContain(from);
    expect(refused(code)).toStrictEqual(['ssh2']);
  });

  it('are those of any other package in a release nobody has connected with', async () => {
    project = await installed('2.0.0', COMPILED);
    const file = 'node_modules/ssh2/package.json';
    const manifest = await readFile(path.join(project.root, file), 'utf8');
    await project.write({ [file]: manifest.replace('"version": "2.0.0"', '"version": "3.0.0"') });
    const code = await functionOf(project, asking('ssh2'));
    const input = await functionInput(project, asking('ssh2'));

    expect(loadersIn(project.root, code)).toStrictEqual(['node_modules/cpu-features/lib/index.js']);
    await expect(selectNodeNativeLoads(input)).rejects.toThrow(
      'A guarded native load has no proved Worker-safe representation',
    );
  });

  it('are left to whoever else asks for them', async () => {
    project = await installed('2.0.0', COMPILED);
    const code = await functionOf(project, { ...asking('ssh2'), ...asking('cpu-features') });

    expect(refused(code)).toStrictEqual(['cpu-features']);
  });
});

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

describe.each(EACH_RELEASE)(
  'ssh2 %s in workerd, installed with both of its addons',
  { timeout: 60_000 },
  (release) => {
    let project: Project | undefined;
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
      project = await installed(release, COMPILED);
      const { root } = project;
      const zlib = { file: 'app/zlib/route.js', code: ZLIB };
      const code = await functionOf(project, { ...LOADING, '/zlib': zlib });
      const [outDir, workDir] = [path.join(root, '.arkor'), path.join(root, 'work')];
      runtime = await functionInWorkerd({ code, outDir, workDir });
    });

    afterAll(async () => {
      await runtime?.dispose();
      await server.close();
      await project?.[Symbol.asyncDispose]();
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
      const onNode = project?.load('.next/server/app/zlib/route.js') as {
        answer: () => unknown;
      };
      const answered = await answer('/zlib', {});

      expect(answered).toStrictEqual(onNode.answer());
      expect(answered).toMatchObject({
        packets: [
          [true, true],
          [true, true],
          [true, true],
        ],
        corrupt: {
          message: 'incorrect header check',
          errno: -3,
          code: 'Z_DATA_ERROR',
        },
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
