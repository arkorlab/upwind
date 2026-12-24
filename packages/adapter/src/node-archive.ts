/* eslint-disable @typescript-eslint/no-magic-numbers -- USTAR field offsets/lengths, compression and byte limits are named binary protocol constants. */
import { gzipSync } from 'node:zlib';

import { compareCodeUnits } from '@stayingupwind/core/util';

const BLOCK = 512;
const MEBIBYTE = 1024 * 1024;
const MAX_FILES = 100_000;
const MAX_ARCHIVE_BYTES = 1024 * MEBIBYTE;
const MAX_COMPRESSED_BYTES = 256 * MEBIBYTE;
const TRAILER_BLOCKS = 2;
const OCTAL_RADIX = 8;
const CHECKSUM_DIGITS = 6;
const CHECKSUM_SPACE = 0x20;
const COMPRESSION_LEVEL = 6;
const FILE_MODE = 0o644;
const EXECUTABLE_MODE = 0o755;
const REGULAR = '0';
/** The type of a pax header, whose records say of the file after it what its own header cannot. */
const PAX_HEADER = 'x';
/** What a pax header is named, as Python's `tarfile` names it: no reader makes a file of it. */
const PAX_HEADER_PATH = { name: '././@PaxHeader', prefix: '' };
const USTAR = {
  name: [0, 100],
  mode: [100, 8],
  uid: [108, 8],
  gid: [116, 8],
  size: [124, 12],
  mtime: [136, 12],
  checksum: [148, 8],
  type: [156, 1],
  magic: [257, 6],
  version: [263, 2],
  prefix: [345, 155],
} as const;
type Field = readonly [offset: number, length: number];

/** The limits `nodeArtifactArchive` holds an archive to before it compresses it. */
export const NODE_ARCHIVE_LIMITS = { files: MAX_FILES, bytes: MAX_ARCHIVE_BYTES } as const;

export interface NodeArchiveFile {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly executable?: boolean | undefined;
}

/** A path as a USTAR header holds it: up to 100 bytes, after a directory of up to 155. */
interface UstarPath {
  readonly name: string;
  readonly prefix: string;
}

/**
 * Refuses a name that is no file's under the artifact's root. It takes any other, however long: the
 * artifact is unpacked on Linux, where a colon, a backslash or a line break is a character like the
 * others.
 */
function assertInside(name: string): void {
  if (
    name.includes('\0') ||
    name.split('/').some((part) => part === '' || part === '.' || part === '..')
  ) {
    throw new Error(`The artifact cannot carry a file named ${JSON.stringify(name)}`);
  }
}

function field(header: Buffer, [start, length]: Field, text: string): void {
  if (Buffer.byteLength(text) > length)
    throw new Error('The artifact has a tar field over its limit');
  header.write(text, start, length, 'utf8');
}

function octal(header: Buffer, location: Field, value: number): void {
  const encoded = value.toString(OCTAL_RADIX).padStart(location[1] - 1, '0');
  field(header, location, `${encoded}\0`);
}

/** The path of a file as a USTAR header holds it, or nothing for one it cannot hold. */
function ustarPath(name: string): UstarPath | undefined {
  if (Buffer.byteLength(name) <= USTAR.name[1]) return { name, prefix: '' };
  const split = [...name.matchAll(/\//gu)]
    .map((match) => match.index)
    .find((at) => {
      return (
        Buffer.byteLength(name.slice(0, at)) <= USTAR.prefix[1] &&
        Buffer.byteLength(name.slice(at + 1)) <= USTAR.name[1]
      );
    });
  return split === undefined
    ? undefined
    : { name: name.slice(split + 1), prefix: name.slice(0, split) };
}

/**
 * What a USTAR header holds of a path it has no room for, beside the pax header that has it all:
 * the file's own name, cut. The path cut there could end at a slash, by which some readers take a
 * file for a directory, whatever its pax header says.
 */
function cutPath(name: string): UstarPath {
  const held = Buffer.alloc(USTAR.name[1]);
  // In whole characters: `write` leaves out one it has no room for.
  const size = held.write(name.slice(name.lastIndexOf('/') + 1));
  return { name: held.toString('utf8', 0, size), prefix: '' };
}

/** The pax record of a file's path, which begins with its own length, those digits counted in. */
function paxPath(name: string): Buffer {
  const record = ` path=${name}\n`;
  const size = Buffer.byteLength(record);
  const digits = String(size + String(size).length).length;
  return Buffer.from(`${size + digits}${record}`);
}

function memberHeader(path: UstarPath, type: string, mode: number, size: number): Buffer {
  const header = Buffer.alloc(BLOCK);
  field(header, USTAR.name, path.name);
  field(header, USTAR.prefix, path.prefix);
  octal(header, USTAR.mode, mode);
  octal(header, USTAR.uid, 0);
  octal(header, USTAR.gid, 0);
  octal(header, USTAR.size, size);
  octal(header, USTAR.mtime, 0);
  header.fill(CHECKSUM_SPACE, USTAR.checksum[0], USTAR.checksum[0] + USTAR.checksum[1]);
  field(header, USTAR.type, type);
  field(header, USTAR.magic, 'ustar\0');
  field(header, USTAR.version, '00');
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  const encoded = checksum.toString(OCTAL_RADIX).padStart(CHECKSUM_DIGITS, '0');
  field(header, USTAR.checksum, `${encoded}\0 `);
  return header;
}

/** What fills a member's contents up to whole blocks. */
function padding(size: number): number {
  return (BLOCK - (size % BLOCK)) % BLOCK;
}

function memberSize(size: number): number {
  return BLOCK + size + padding(size);
}

/** What a file takes in an archive: its header and its contents, and its name where that is long. */
export function archivedSize(name: string, size: number): number {
  const path = ustarPath(name) === undefined ? memberSize(paxPath(name).byteLength) : 0;
  return path + memberSize(size);
}

/** A file as it is in an archive, after the pax header of a path its own header cannot hold. */
function archived({ name, bytes, executable }: NodeArchiveFile): Uint8Array[] {
  const mode = executable === true ? EXECUTABLE_MODE : FILE_MODE;
  const path = ustarPath(name);
  const file = [
    memberHeader(path ?? cutPath(name), REGULAR, mode, bytes.byteLength),
    bytes,
    Buffer.alloc(padding(bytes.byteLength)),
  ];
  if (path !== undefined) return file;
  const record = paxPath(name);
  return [
    memberHeader(PAX_HEADER_PATH, PAX_HEADER, FILE_MODE, record.byteLength),
    record,
    Buffer.alloc(padding(record.byteLength)),
    ...file,
  ];
}

function assertUnique(name: string, seen: Set<string>): void {
  if (seen.has(name)) throw new Error(`The artifact has two files named ${JSON.stringify(name)}`);
  const parts = name.split('/');
  for (let at = 1; at < parts.length; at += 1) {
    const directory = parts.slice(0, at).join('/');
    if (seen.has(directory))
      throw new Error(`The artifact has a file and a directory named ${JSON.stringify(directory)}`);
  }
  seen.add(name);
}

/**
 * Canonical USTAR: sorted, unique regular files, fixed ownership/time/mode, no links. A path too
 * long for a USTAR header is in a pax header before its file (POSIX.1-2001), which GNU tar, BusyBox,
 * libarchive, Go's library (Docker's) and Python's read. An archive of shorter paths has none.
 */
export function nodeArtifactArchive(files: readonly NodeArchiveFile[]): Uint8Array {
  if (files.length > MAX_FILES) throw new Error('The artifact has too many files');
  const chunks: Uint8Array[] = [];
  const seen = new Set<string>();
  let size = BLOCK * TRAILER_BLOCKS;
  const ordered = files.toSorted((a, b) => compareCodeUnits(a.name, b.name));
  for (const file of ordered) {
    assertInside(file.name);
    assertUnique(file.name, seen);
    size += archivedSize(file.name, file.bytes.byteLength);
    if (size > MAX_ARCHIVE_BYTES)
      throw new Error('The artifact exceeds its uncompressed size limit');
    chunks.push(...archived(file));
  }
  chunks.push(Buffer.alloc(BLOCK * TRAILER_BLOCKS));
  const compressed = gzipSync(Buffer.concat(chunks), { level: COMPRESSION_LEVEL });
  if (compressed.byteLength > MAX_COMPRESSED_BYTES)
    throw new Error('The artifact exceeds its compressed size limit');
  return compressed;
}
