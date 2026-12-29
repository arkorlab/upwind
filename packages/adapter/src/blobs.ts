import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';

import type { BlobRef } from '@stayingupwind/core/bundle';

const BLOB_MODULE_PREFIX = 'blobs/';

/** Module name a blob is shipped under; the runtime reads it back at `/bundle/blobs/<sha256>`. */
export function blobModuleName(sha256: string): string {
  return `${BLOB_MODULE_PREFIX}${sha256}`;
}

/** Whether a Function's module is such a blob: a prerendered body, or a file the Function answers. */
export function isBlobModule(name: string): boolean {
  return name.startsWith(BLOB_MODULE_PREFIX);
}

/**
 * Content-addressed files under `<outDir>/blobs/<sha256>`. Writing the same bytes twice costs one
 * hash and no second write, so a shell that several routes share is stored once. The bytes are
 * what is shared; each reference carries the media type its own caller named, since two files
 * with the same bytes — two empty ones, say — need not be the same kind of file.
 *
 * Read, hashed and written synchronously. A build stores thousands of small files one after another
 * and has nothing else to do meanwhile, and an asynchronous call goes to the thread pool and back
 * several times for each: that took several times as long as the files themselves.
 */
export class BlobStore {
  readonly #dir: string;
  readonly #seen = new Map<string, number>();

  constructor(outDir: string) {
    this.#dir = path.join(outDir, 'blobs');
  }

  async init(): Promise<void> {
    await mkdir(this.#dir, { recursive: true });
  }

  put(bytes: Uint8Array, contentType: string): Promise<BlobRef> {
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (!this.#seen.has(sha256)) {
      writeFileSync(path.join(this.#dir, sha256), bytes);
      this.#seen.set(sha256, bytes.byteLength);
    }
    return Promise.resolve({ sha256, byteLength: bytes.byteLength, contentType });
  }

  /** Reuse the stored length and digest when a Function carries an already collected body or file. */
  reference(sha256: string, contentType: string): BlobRef | undefined {
    const byteLength = this.#seen.get(sha256);
    return byteLength === undefined ? undefined : { sha256, byteLength, contentType };
  }

  async putText(text: string, contentType: string): Promise<BlobRef> {
    return this.put(new TextEncoder().encode(text), contentType);
  }

  async putFile(filePath: string, contentType: string): Promise<BlobRef> {
    return this.put(readFileSync(filePath), contentType);
  }

  /** What a blob of this build holds, as text. */
  text(blob: BlobRef): string {
    return readFileSync(path.join(this.#dir, blob.sha256), 'utf8');
  }

  /**
   * Remove every blob this build wrote that `keep` does not name. A build that weighed its
   * application as one Function before splitting it wrote that Function's modules too, and a blob
   * nothing in the bundle names is one a host would have no reason to keep.
   */
  async prune(keep: ReadonlySet<string>): Promise<void> {
    // Deleting from a map while it is iterated is defined: what is deleted is not visited again.
    for (const sha256 of this.#seen.keys()) {
      if (!keep.has(sha256)) {
        await rm(path.join(this.#dir, sha256), { force: true });
        this.#seen.delete(sha256);
      }
    }
  }

  get count(): number {
    return this.#seen.size;
  }
}

const JAVASCRIPT = 'text/javascript; charset=utf-8';
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.xhtml': 'application/xhtml+xml',
  '.rsc': 'text/x-component',
  '.js': JAVASCRIPT,
  '.mjs': JAVASCRIPT,
  '.cjs': JAVASCRIPT,
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.jsonld': 'application/ld+json',
  '.geojson': 'application/geo+json',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.ics': 'text/calendar',
  '.vcf': 'text/vcard',
  '.xml': 'application/xml',
  '.rss': 'application/rss+xml',
  '.atom': 'application/atom+xml',
  '.yaml': 'application/yaml',
  '.yml': 'application/yaml',
  '.toml': 'application/toml',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.apng': 'image/apng',
  '.jxl': 'image/jxl',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.heic': 'image/heic',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.rtf': 'application/rtf',
  '.epub': 'application/epub+zip',
  '.zip': 'application/zip',
  '.gz': 'application/gzip',
  '.tar': 'application/x-tar',
  '.7z': 'application/x-7z-compressed',
  '.rar': 'application/vnd.rar',
  '.gltf': 'model/gltf+json',
  '.glb': 'model/gltf-binary',
  '.usdz': 'model/vnd.usdz+zip',
  '.mp4': 'video/mp4',
  '.m4v': 'video/x-m4v',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/matroska',
  '.avi': 'video/x-msvideo',
  '.mpg': 'video/mpeg',
  '.mpeg': 'video/mpeg',
  '.ogv': 'video/ogg',
  '.3gp': 'video/3gpp',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.mpd': 'application/dash+xml',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.mp3': 'audio/mpeg',
  '.weba': 'audio/webm',
  '.mid': 'audio/midi',
  '.vtt': 'text/vtt',
  '.srt': 'application/x-subrip',
};

/** Content type from a file name; `application/octet-stream` for anything unlisted. */
export function contentTypeFor(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  return CONTENT_TYPES[ext] ?? 'application/octet-stream';
}
