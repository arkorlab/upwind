import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { archivedSize, nodeArtifactArchive } from '../src/node-archive.ts';

interface TarFile {
  readonly name: string;
  readonly mode: number;
  readonly owner: readonly number[];
  readonly timestamp: number;
  readonly type: string;
  readonly link: string;
  readonly bytes: Buffer;
  readonly validChecksum: boolean;
}

function stringOf(header: Buffer, start: number, length: number): string {
  return (
    header
      .subarray(start, start + length)
      .toString()
      .split('\0', 1)[0] ?? ''
  );
}

function numberOf(header: Buffer, start: number, length: number): number {
  return Number.parseInt(stringOf(header, start, length), 8);
}

/** The path a pax header gives the file after it: its one record, which says its own length. */
function paxPathOf(records: Buffer): string {
  const [, length, name] = /^(\d+) path=(.*)\n$/su.exec(records.toString()) ?? [];
  if (name === undefined || Number(length) !== records.byteLength)
    throw new Error(`Not a pax record of a path: ${JSON.stringify(records.toString())}`);
  return name;
}

function filesOf(archive: Uint8Array): TarFile[] {
  const tar = gunzipSync(archive);
  const files: TarFile[] = [];
  let paxPath: string | undefined;
  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const size = numberOf(header, 124, 12);
    const prefix = stringOf(header, 345, 155);
    const name = stringOf(header, 0, 100);
    const recorded = numberOf(header, 148, 8);
    const checksumHeader = Buffer.from(header);
    checksumHeader.fill(0x20, 148, 156);
    const type = stringOf(header, 156, 1);
    const bytes = tar.subarray(offset + 512, offset + 512 + size);
    const validChecksum = checksumHeader.reduce((sum, byte) => sum + byte, 0) === recorded;
    offset += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x' && validChecksum) {
      paxPath = paxPathOf(bytes);
      continue;
    }
    files.push({
      name: paxPath ?? (prefix === '' ? name : `${prefix}/${name}`),
      mode: numberOf(header, 100, 8),
      owner: [numberOf(header, 108, 8), numberOf(header, 116, 8)],
      timestamp: numberOf(header, 136, 12),
      type,
      link: stringOf(header, 157, 100),
      bytes,
      validChecksum,
    });
    paxPath = undefined;
  }
  return files;
}

/** A path of `length` characters, in directories a file system takes. */
function pathOf(length: number): string {
  return Array.from({ length }, (_, at) => (at % 200 === 199 ? '/' : 'd')).join('');
}

/** Names a project's files may have on Linux, where the artifact is built and unpacked. */
const NAMES = [
  'project/2026-12-24T10:00:00.json',
  String.raw`project/back\slash.txt`,
  'project/line\nbreak.txt',
  'project/-rf',
  // Over the 100 bytes of a USTAR name, with no directory to put before it, or one too long to be.
  `project/${'n'.repeat(101)}`,
  `project/${'n'.repeat(250)}.txt`,
  `${'p'.repeat(156)}/${'n'.repeat(100)}`,
  `project/${'データ'.repeat(28)}`,
  // As a pnpm store names a package's files.
  `project/node_modules/.pnpm/${'next@16.4.6_'.repeat(10)}/node_modules/@opentelemetry/semantic-conventions/build/esm/experimental_attributes_of_every_kind.js`,
  // The first makes a record of 999 bytes, and the length of the second's takes a digit more.
  pathOf(989),
  pathOf(990),
  // The 100th byte is a slash, or is within a character.
  `${'p'.repeat(99)}/${'n'.repeat(120)}`,
  `${'p'.repeat(99)}モ${'n'.repeat(120)}`,
  // A line break is part of a record, whose length says where it ends.
  `project/${'n'.repeat(120)}\n12 path=no\n`,
];

/** A file under each of them, every other one executable. */
const NAMED = NAMES.map((name, i) => ({ name, bytes: Buffer.from(name), executable: i % 2 > 0 }));

describe('canonical Node Function archive', () => {
  it('orders distinct Unicode spellings by code units even when locale collation treats them as equal', () => {
    const input = [
      { name: 'project/caf\u{E9}.txt', bytes: new Uint8Array([1]) },
      { name: 'project/cafe\u{301}.txt', bytes: new Uint8Array([2]) },
    ];
    const archive = nodeArtifactArchive(input);

    expect(archive).toStrictEqual(nodeArtifactArchive(input.toReversed()));
    expect(filesOf(archive).map(({ name }) => name)).toStrictEqual([
      'project/cafe\u{301}.txt',
      'project/caf\u{E9}.txt',
    ]);
  });

  it('is input-order independent and preserves regular bytes with fixed ownership/time and explicit executable mode', () => {
    const input = [
      { name: 'project/native/addon.node', bytes: new Uint8Array([0, 1, 255]) },
      {
        name: 'upwind/server.mjs',
        bytes: new TextEncoder().encode('export {};\n'),
        executable: true,
      },
    ];
    const archive = nodeArtifactArchive(input);
    const files = filesOf(archive);

    expect(archive).toStrictEqual(nodeArtifactArchive(input.toReversed()));
    expect(files).toStrictEqual([
      {
        name: 'project/native/addon.node',
        mode: 0o644,
        owner: [0, 0],
        timestamp: 0,
        type: '0',
        link: '',
        bytes: Buffer.from([0, 1, 255]),
        validChecksum: true,
      },
      {
        name: 'upwind/server.mjs',
        mode: 0o755,
        owner: [0, 0],
        timestamp: 0,
        type: '0',
        link: '',
        bytes: Buffer.from('export {};\n'),
        validChecksum: true,
      },
    ]);
  });

  it('uses the USTAR prefix/name split for a portable 240-character path', () => {
    const name = `${'p'.repeat(139)}/${'n'.repeat(100)}`;
    const files = filesOf(nodeArtifactArchive([{ name, bytes: new Uint8Array([7]) }]));

    expect(
      files.map((file) => {
        return {
          name: file.name,
          bytes: [...file.bytes],
          validChecksum: file.validChecksum,
        };
      }),
    ).toStrictEqual([{ name, bytes: [7], validChecksum: true }]);
  });

  it('carries a file under the name it has, however long and whatever is in it', () => {
    const archive = nodeArtifactArchive(NAMED);
    const files = filesOf(archive);
    const carried = new Map(files.map((file) => [file.name, file]));

    expect(archive).toStrictEqual(nodeArtifactArchive(NAMED.toReversed()));
    expect(files).toHaveLength(NAMES.length);
    expect(NAMED.map(({ name }) => carried.get(name))).toStrictEqual(
      NAMED.map(({ name, bytes, executable }) => {
        const mode = executable ? 0o755 : 0o644;
        const fixed = { owner: [0, 0], timestamp: 0, type: '0', link: '', validChecksum: true };
        return { name, mode, bytes, ...fixed };
      }),
    );
  });

  it.each([
    // Cut there, the path would end at it, and some readers take such a file for a directory.
    ['where the 100th byte is a slash', `${'p'.repeat(99)}/${'n'.repeat(120)}`, 'n'.repeat(100)],
    ['in whole characters', `project/${'データ'.repeat(28)}`, 'データ'.repeat(11)],
    ['in full where it is short', `${'deep/'.repeat(60)}model.bin`, 'model.bin'],
  ])('has the file’s own name after a pax header, %s', (_, name, own) => {
    const tar = gunzipSync(nodeArtifactArchive([{ name, bytes: new Uint8Array() }]));

    // After the pax header, and the block of its one record.
    expect(stringOf(tar.subarray(1024), 0, 100)).toBe(own);
  });

  it.each([
    ['a short name', 2, 'name.txt'],
    ['a name its header holds in two parts', 2, `${'p'.repeat(139)}/${'n'.repeat(100)}`],
    // The header of the pax records, and the one record in it.
    ['a name its header cannot hold', 4, 'n'.repeat(101)],
    ['a name that fills a block', 5, `project/${'データ'.repeat(28)}/${'モデル'.repeat(28)}`],
  ])('takes for a file of %s the %i blocks `archivedSize` counts', (_, blocks, name) => {
    const archive = nodeArtifactArchive([{ name, bytes: new Uint8Array([7]) }]);

    expect(archivedSize(name, 1)).toBe(blocks * 512);
    // The archive ends with two empty ones.
    expect(gunzipSync(archive).byteLength).toBe((blocks + 2) * 512);
  });

  it.each(['/absolute', '../parent', 'a/../parent', 'a/./same', 'a//empty', 'a/', 'a\0nul', ''])(
    'rejects %j, which names no file under its root',
    (name) => {
      expect(() => nodeArtifactArchive([{ name, bytes: new Uint8Array() }])).toThrow(
        `The artifact cannot carry a file named ${JSON.stringify(name)}`,
      );
    },
  );

  it.each([
    ['same', 'same'],
    ['file', 'file/child'],
    ['file/child', 'file'],
  ])('rejects duplicate paths and file/directory conflicts %j', (left, right) => {
    expect(() => {
      return nodeArtifactArchive([
        { name: left, bytes: new Uint8Array() },
        { name: right, bytes: new Uint8Array() },
      ]);
    }).toThrow(Error);
  });

  it('rejects the file-count limit before constructing an archive', () => {
    const member = { name: 'one', bytes: new Uint8Array() };

    expect(() => nodeArtifactArchive(Array.from({ length: 100_001 }, () => member))).toThrow(
      'The artifact has too many files',
    );
  });
});

describe('an unpacked Function archive', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'upwind-node-archive-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  // Windows keeps no file under some of these names.
  it.skipIf(process.platform === 'win32')(
    'has each file where it was, as `tar` reads it',
    async () => {
      const archive = path.join(directory, 'artifact.tar.gz');
      const root = path.join(directory, 'root');
      await mkdir(root);
      await writeFile(archive, nodeArtifactArchive(NAMED));
      await promisify(execFile)('tar', ['-xzpf', archive, '-C', root]);
      const entries = await readdir(root, { recursive: true, withFileTypes: true });
      const unpacked = entries
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)));

      expect(new Set(unpacked)).toStrictEqual(new Set(NAMES));

      for (const { name, bytes, executable } of NAMED) {
        const file = path.join(root, name);

        await expect(readFile(file)).resolves.toStrictEqual(bytes);

        const { mode } = await stat(file);

        // eslint-disable-next-line no-bitwise -- The permission bits of a file's mode.
        expect(mode & 0o777).toBe(executable ? 0o755 : 0o644);
      }
    },
  );
});
