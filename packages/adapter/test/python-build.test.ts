import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { BlobStore } from '../src/blobs.ts';
import { NODE_ARCHIVE_LIMITS } from '../src/node-archive.ts';
import {
  type PythonBuild,
  pythonBuildOf,
  refusePythonOnNode,
  withPythonRoutes,
} from '../src/python-build.ts';

const HANDLER =
  'from http.server import BaseHTTPRequestHandler\n\nclass handler(BaseHTTPRequestHandler):\n    pass\n';
const BLOCK = 512;
const NAME_LENGTH = 100;
const MODE_OFFSET = 100;
const MODE_LENGTH = 8;
const SIZE_OFFSET = 124;
const SIZE_LENGTH = 12;
const PREFIX_OFFSET = 345;
const PREFIX_LENGTH = 155;
const TYPE_OFFSET = 156;
const PAX_PATH = /^\d+ path=(.*)\n$/su;
const OCTAL = 8;

/** The files of a tar.gz, by name: what each holds, and its mode. */
function untarredWithModes(archive: Uint8Array): Map<string, { content: string; mode: number }> {
  const tar = gunzipSync(archive);
  const files = new Map<string, { content: string; mode: number }>();
  const text = (start: number, length: number): string =>
    new TextDecoder().decode(tar.subarray(start, start + length)).split('\0', 1)[0] ?? '';
  let offset = 0;
  let long: string | undefined;
  while (offset + BLOCK <= tar.length && tar[offset] !== 0) {
    const prefix = text(offset + PREFIX_OFFSET, PREFIX_LENGTH);
    const name = text(offset, NAME_LENGTH);
    const size = Number.parseInt(text(offset + SIZE_OFFSET, SIZE_LENGTH).trim(), OCTAL);
    const mode = Number.parseInt(text(offset + MODE_OFFSET, MODE_LENGTH).trim(), OCTAL);
    const start = offset + BLOCK;
    const content = text(start, size);
    if (text(offset + TYPE_OFFSET, 1) === 'x') {
      long = PAX_PATH.exec(content)?.[1];
    } else {
      files.set(long ?? (prefix === '' ? name : `${prefix}/${name}`), { content, mode });
      long = undefined;
    }
    offset = start + Math.ceil(size / BLOCK) * BLOCK;
  }
  return files;
}

/** The files of a tar.gz, by name. */
function untarred(archive: Uint8Array): Map<string, string> {
  return new Map(
    [...untarredWithModes(archive)].map(([name, { content }]) => [name, content] as const),
  );
}

describe('a build with Python Functions', () => {
  let project: string;
  let outDir: string;
  let blobs: BlobStore;

  async function write(files: Record<string, string>): Promise<void> {
    for (const [file, content] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(project, file)), { recursive: true });
      await writeFile(path.join(project, file), content);
    }
  }

  function build(basePath = '', exported = false): Promise<PythonBuild | undefined> {
    const ctx = { projectDir: project, distDir: path.join(project, '.next'), config: { basePath } };
    return pythonBuildOf(ctx, { outDir, exported, blobs });
  }

  beforeEach(async () => {
    project = await mkdtemp(path.join(tmpdir(), 'upwind-python-build-'));
    outDir = path.join(project, '.arkor');
    blobs = new BlobStore(outDir);
    await blobs.init();
  });

  afterEach(async () => {
    await rm(project, { recursive: true, force: true });
  });

  it('has none without a function', async () => {
    await write({ 'api/_http.py': 'def respond():\n    pass\n', 'app/page.tsx': '' });

    await expect(build()).resolves.toBeUndefined();
  });

  it('adds each function’s routes, and the artifact a host builds their container from', async () => {
    await write({
      'api/compute.py': HANDLER,
      'api/v1/index.py': 'app = object()\n',
      'api/_http.py': 'def respond():\n    pass\n',
      'api/_model/model.json': '{"weights": []}',
      'requirements.txt': 'numpy\n',
      '.env': 'SHARED=1\n',
      '.env.local': 'SECRET=1\n',
      '.env.production.local': 'SECRET=1\n',
      '.gitignore': 'node_modules\n',
      '.git/HEAD': 'ref: refs/heads/main\n',
      '.next/server/app.js': '',
      '.arkor/bundle.json': '{}',
      '.venv/lib/site.py': '',
      'api/__pycache__/compute.cpython-312.pyc': '',
      'node_modules/next/package.json': '{}',
      'public/logo.svg': '<svg/>',
      'package-lock.json': '{}',
      'scripts/fetch.mjs': '',
      '.upwind-python/server.py': 'the project’s own, which the adapter’s replaces',
    });
    const python = await build();

    expect(python?.entrypoints).toStrictEqual([
      { id: 'python:/api/compute', kind: 'app-route', pathname: '/api/compute', runtime: 'python' },
      { id: 'python:/api/v1', kind: 'app-route', pathname: '/api/v1', runtime: 'python' },
      {
        id: 'python:/api/v1/index',
        kind: 'app-route',
        pathname: '/api/v1/index',
        runtime: 'python',
      },
    ]);
    expect(python?.spec).toMatchObject({
      version: '3.12',
      dependencies: 'requirements.txt',
      server: '.upwind-python/server.py',
      entries: {
        '/api/compute': 'api/compute.py',
        '/api/v1': 'api/v1/index.py',
        '/api/v1/index': 'api/v1/index.py',
      },
    });
    expect(python?.spec.artifact.contentType).toBe('application/gzip');

    const archive = await readFile(path.join(outDir, 'blobs', python?.spec.artifact.sha256 ?? ''));
    const files = untarred(archive);

    expect(new Set(files.keys())).toStrictEqual(
      new Set([
        '.env',
        '.upwind-python/entries.json',
        '.upwind-python/server.py',
        'api/_http.py',
        'api/_model/model.json',
        'api/compute.py',
        'api/v1/index.py',
        'requirements.txt',
        'scripts/fetch.mjs',
      ]),
    );
    expect(files.get('.upwind-python/server.py')).toContain('def main() -> None:');
    expect(JSON.parse(files.get('.upwind-python/entries.json') ?? '')).toStrictEqual({
      entries: {
        '/api/compute': { file: 'api/compute.py' },
        '/api/v1': { file: 'api/v1/index.py' },
        '/api/v1/index': { file: 'api/v1/index.py' },
      },
    });
  });

  it("leaves out the project's own public directory, not one deeper down, and .upwind", async () => {
    await write({
      'api/public/status.py': HANDLER,
      'public/logo.svg': '<svg/>',
      '.upwind/auth-secret': 'secret',
      '.upwind/storage/d1.sqlite': '',
    });
    const python = await build();

    expect(python?.spec.entries).toStrictEqual({ '/api/public/status': 'api/public/status.py' });

    const files = untarred(
      await readFile(path.join(outDir, 'blobs', python?.spec.artifact.sha256 ?? '')),
    );

    expect([...files.keys()].filter((name) => !name.startsWith('.upwind-python/'))).toStrictEqual([
      'api/public/status.py',
    ]);
  });

  it('leaves out version control, whose settings may hold credentials', async () => {
    await write({
      'api/x.py': HANDLER,
      '.git/config': '',
      '.hg/hgrc': '[auth]\nx.password = secret\n',
      '.svn/wc.db': '',
      '.bzr/branch/branch.conf': '',
    });
    const python = await build();
    const files = untarred(
      await readFile(path.join(outDir, 'blobs', python?.spec.artifact.sha256 ?? '')),
    );

    expect([...files.keys()].filter((name) => !name.startsWith('.upwind-python/'))).toStrictEqual([
      'api/x.py',
    ]);
  });

  // Windows keeps no file under some of these names.
  it.skipIf(process.platform === 'win32')(
    'carries a file under the name it has, however long and whatever is in it',
    async () => {
      const deep = 'deeper-than-a-header-holds/'.repeat(12);
      const names = [
        'data/2026-12-24T10:00:00.json',
        String.raw`data/back\slash.txt`,
        'data/line\nbreak.txt',
        `data/${'データ'.repeat(28)}`,
        `data/${deep}model.bin`,
      ];
      await write({
        'api/x.py': HANDLER,
        ...Object.fromEntries(names.map((name) => [name, `the content of ${name}`])),
      });
      const python = await build();
      const files = untarred(
        await readFile(path.join(outDir, 'blobs', python?.spec.artifact.sha256 ?? '')),
      );

      expect(names.map((name) => files.get(name))).toStrictEqual(
        names.map((name) => `the content of ${name}`),
      );
    },
  );

  it('refuses a project too large for the artifact before it reads its files', async () => {
    await write({ 'api/x.py': HANDLER, 'data/huge.bin': '' });
    // Sparse: as large as the limit on disk's word, without the bytes.
    await truncate(path.join(project, 'data/huge.bin'), NODE_ARCHIVE_LIMITS.bytes);

    await expect(build()).rejects.toThrow(
      "the project's files, up to data/huge.bin, are more than the Python Functions' artifact carries",
    );
  });

  it('refuses a dependency manifest that is a link, which the artifact does not carry', async () => {
    await write({ 'api/x.py': HANDLER, 'deps/requirements.txt': 'pandas\n' });
    await symlink(
      path.join(project, 'deps/requirements.txt'),
      path.join(project, 'requirements.txt'),
    );

    await expect(build()).rejects.toThrow(
      "requirements.txt, the Python Functions' dependency manifest, is a link",
    );
  });

  it('keeps a file executable that is executable in the project, and no other', async () => {
    await write({ 'api/run.py': HANDLER, 'bin/tool.sh': '#!/bin/sh\necho ok\n' });
    await chmod(path.join(project, 'bin/tool.sh'), 0o755);
    const python = await build();
    const files = untarredWithModes(
      await readFile(path.join(outDir, 'blobs', python?.spec.artifact.sha256 ?? '')),
    );

    expect(files.get('bin/tool.sh')?.mode).toBe(0o755);
    expect(files.get('api/run.py')?.mode).toBe(0o644);
  });

  it('refuses two functions that answer one path, and one its artifact would leave out', async () => {
    await write({ 'api/x.py': HANDLER, 'api/x/index.py': HANDLER });

    await expect(build()).rejects.toThrow(
      'api/x/index.py and api/x.py both answer /api/x. Keep one of them.',
    );

    await rm(path.join(project, 'api'), { recursive: true });
    await write({ 'api/venv/x.py': HANDLER });

    await expect(build()).rejects.toThrow(
      "api/venv/x.py is in a directory the Python Functions' artifact leaves out",
    );
  });

  it('takes the version and the manifest every function agrees on', async () => {
    await write({
      'api/a.py': HANDLER,
      'api/b.py': HANDLER,
      'pyproject.toml': '[project]\nname = "x"\nrequires-python = ">=3.13"\n',
    });

    await expect(build()).resolves.toMatchObject({
      spec: { version: '3.14', dependencies: 'pyproject.toml' },
    });
  });

  it('refuses functions that ask for different versions or manifests', async () => {
    await write({ 'api/a/x.py': HANDLER, 'api/b.py': HANDLER, 'api/a/.python-version': '3.13\n' });

    await expect(build()).rejects.toThrow(
      'api/a/x.py and api/b.py ask for different Python versions (3.13, 3.12)',
    );

    await rm(path.join(project, 'api/a/.python-version'));
    await write({ 'api/a/requirements.txt': 'pandas\n' });

    await expect(build()).rejects.toThrow(
      'api/a/x.py and api/b.py ask for different dependency manifests (api/a/requirements.txt, none)',
    );
  });

  it('refuses what it cannot answer yet, naming the function', async () => {
    await write({ 'api/compute.py': HANDLER });

    await expect(build('/docs')).rejects.toThrow('cannot be used with `basePath` ("/docs")');
    await expect(build('', true)).rejects.toThrow('a static export');

    await write({ 'api/users/[id].py': HANDLER });

    await expect(build()).rejects.toThrow(
      'api/users/[id].py: a Python Function with a dynamic segment',
    );
    await expect(refusePythonOnNode(project)).rejects.toThrow(
      'Python Functions (api/compute.py) require the cloudflare target',
    );
  });

  it.each(['api/a:b.py', String.raw`api/a\b.py`, 'api/a\nb.py', `api/${'deep/'.repeat(47)}x.py`])(
    'refuses the function %j, whose path the bundle does not take',
    async (file) => {
      await write({ [file]: HANDLER });

      await expect(build()).rejects.toThrow(
        `${JSON.stringify(file)}: the path of a Python Function, or of its dependency manifest, has at most 240 characters`,
      );
    },
  );

  it('refuses a dependency manifest whose path the bundle does not take', async () => {
    const directory = `api/${'deep/'.repeat(45)}`;
    await write({ [`${directory}x.py`]: HANDLER, [`${directory}requirements.txt`]: 'numpy\n' });

    await expect(build()).rejects.toThrow(`"${directory}requirements.txt": the path of`);
  });

  // Elsewhere a file system may refuse such a name.
  it.runIf(process.platform === 'linux').each([
    ['data/caf', '.txt', ''],
    ['data/caf', '/x.txt', ''],
    ['api/caf', '.py', HANDLER],
  ])('names the file %s�%s, whose name is not UTF-8', async (before, after, content) => {
    await write({ 'api/compute.py': HANDLER, 'data/model.txt': '' });
    // As a Latin-1 archive leaves the last letter of a "café".
    const start = Buffer.from(path.join(project, before));
    const name = Buffer.concat([start, Buffer.from([0xe9]), Buffer.from(after)]);
    await mkdir(name.subarray(0, name.lastIndexOf('/')), { recursive: true });
    await writeFile(name, content);

    await expect(build()).rejects.toThrow(
      /(?:api|data)\/caf\u{FFFD}\S*: a file or directory whose name is not UTF-8/u,
    );
  });

  it("refuses a route the application answers too, and adds the rest to the manifest's", async () => {
    await write({ 'api/compute.py': HANDLER });
    const python = await build();
    const page = { id: 'app/page', kind: 'app-page', pathname: '/' } as const;

    expect(withPythonRoutes([page], python, { prerenders: [], files: [] })).toStrictEqual([
      page,
      ...(python?.entrypoints ?? []),
    ]);
    expect(withPythonRoutes([page], undefined, { prerenders: [], files: [] })).toStrictEqual([
      page,
    ]);
    expect(() => {
      withPythonRoutes([page], python, { prerenders: [{ pathname: '/api/compute' }], files: [] });
    }).toThrow('api/compute.py answers /api/compute, which the application answers too');
  });
});
