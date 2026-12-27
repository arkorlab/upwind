import { readFileSync, readlinkSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

import { Ignore } from './ignore.ts';
import { type Change, hashOf, statOf } from './protocol.ts';
import { walk, Watcher } from './watcher.ts';

export interface SyncOptions {
  include: string[];
  /** How long the tree must be quiet before a change is sent. Editors write in more than one step. */
  settleMs: number;
  /** The longest a burst is held. A branch switch is one batch; a stream of saves is not held forever. */
  burstMs: number;
  /** Send only the changed middle of files larger than this. `Infinity` always sends the whole file. */
  patchAbove: number;
}

export const DEFAULT_SYNC: SyncOptions = {
  include: [],
  settleMs: 2,
  burstMs: 40,
  patchAbove: 64 * 1024,
};

interface Known {
  hash: string;
  size: number;
  /** Not the time of modification, which a change of mode leaves as it was. */
  ctimeMs: number;
  /** Kept for files a patch could be worth it for. */
  content?: Buffer;
}

type ReadFile = Known & { body: Buffer; mode: number; target?: string };

export interface Batch {
  changes: Change[];
  bodies: Buffer[];
  /** `performance.now()` when the first change of the batch was seen, and when it was read. */
  seenAt: number;
  readAt: number;
}

/** Watches the local tree and turns what happens in it into batches of changes. It never writes to it. */
export class SourceTree {
  readonly root: string;
  readonly ignore: Ignore;
  readonly #options: SyncOptions;
  readonly #known = new Map<string, Known>();
  readonly #watcher: Watcher;
  readonly #emit: (batch: Batch) => void;
  readonly #dirty = new Set<string>();
  #timer: NodeJS.Timeout | undefined;
  #firstAt = 0;
  #flushing: Promise<void> = Promise.resolve();

  constructor(root: string, git: boolean, options: SyncOptions, emit: (batch: Batch) => void) {
    this.root = root;
    this.#options = options;
    this.#emit = emit;
    this.ignore = new Ignore(root, git, options.include);
    // Watch first and read after, so that nothing falls between the two.
    this.#watcher = new Watcher(
      root,
      (path) => this.ignore.never(path),
      (path) => this.#touch(path),
    );
    for (const path of this.ignore.list(() => walk(root, (at) => this.ignore.never(at))))
      this.#read(path);
  }

  get watches() {
    return this.#watcher.count;
  }

  manifest(): Record<string, string> {
    return Object.fromEntries([...this.#known].map(([path, { hash }]) => [path, hash]));
  }

  size(paths: Iterable<string>) {
    let bytes = 0;
    for (const path of paths) bytes += this.#known.get(path)?.size ?? 0;
    return bytes;
  }

  #touch(path: string) {
    if (path === '.gitignore' || path.endsWith('/.gitignore')) this.ignore.reset();
    const now = performance.now();
    if (this.#dirty.size === 0) this.#firstAt = now;
    this.#dirty.add(path);
    clearTimeout(this.#timer);
    const left = this.#options.burstMs - (now - this.#firstAt);
    this.#timer = setTimeout(
      () => this.#flush(),
      Math.max(0, Math.min(this.#options.settleMs, left)),
    );
  }

  #flush() {
    const paths = [...this.#dirty];
    const seenAt = this.#firstAt;
    this.#dirty.clear();
    // One after the other: a later batch must never overtake an earlier one.
    this.#flushing = this.#flushing.then(async () => {
      const batch: Batch = { changes: [], bodies: [], seenAt, readAt: 0 };
      for (const path of paths) {
        try {
          await this.#collect(path, batch);
        } catch {
          // It changed again under the reading of it, and that change is a path of the next batch.
          // Nothing thrown here may break the chain: every later save waits on it.
        }
      }
      batch.readAt = performance.now();
      if (batch.changes.length > 0) this.#emit(batch);
    });
  }

  async #collect(path: string, batch: Batch): Promise<void> {
    const stat = statOf(join(this.root, path));
    if (!stat) {
      this.#watcher.forget(path);
      for (const known of this.#known.has(path) ? [path] : [...this.#known.keys()]) {
        if (known !== path && !known.startsWith(`${path}/`)) continue;
        this.#known.delete(known);
        batch.changes.push({ op: 'delete', path: known });
      }
      return;
    }
    if (!this.#known.has(path) && (await this.ignore.ignored(path))) return;
    if (stat.isDirectory()) {
      if (this.#known.delete(path)) batch.changes.push({ op: 'delete', path });
      this.#watcher.add(path);
      const inside = walk(this.root, (at) => this.ignore.never(at), join(this.root, path));
      for (const child of inside) await this.#collect(child, batch);
      return;
    }
    const before = this.#known.get(path);
    // A save that truncates and then writes is seen between the two. Its other half is on its way,
    // and touches the path again; if it never comes, the file is empty and is sent then.
    if (stat.size === 0 && before && before.size > 0) {
      await new Promise((r) => setTimeout(r, 15));
    }
    const after = this.#read(path);
    if (!after || after.hash === before?.hash) return;
    this.#push(path, after, batch, before);
  }

  /** Reads a file into what is known of the tree. */
  #read(path: string): ReadFile | undefined {
    try {
      const full = join(this.root, path);
      const stat = statOf(full);
      if (!stat) return undefined;
      if (stat.isSymbolicLink()) {
        const target = readlinkSync(full);
        // A link out of the tree would point at nothing there, or at something it should not.
        if (!resolve(dirname(full), target).startsWith(this.root + sep)) return undefined;
        const known = { hash: `link:${target}`, size: 0, ctimeMs: stat.ctimeMs };
        this.#known.set(path, known);
        return { ...known, body: Buffer.alloc(0), mode: 0, target };
      }
      if (!stat.isFile()) return undefined;
      const body = readFileSync(full);
      const known: Known = {
        hash: hashOf(body, stat.mode),
        size: body.length,
        ctimeMs: stat.ctimeMs,
      };
      if (body.length > this.#options.patchAbove && body.length < 8 << 20) known.content = body;
      this.#known.set(path, known);
      return { ...known, body, mode: stat.mode & 0o777 };
    } catch {
      return undefined;
    }
  }

  #push(path: string, file: ReadFile, batch: Batch, before?: Known) {
    if (file.target !== undefined) {
      batch.changes.push({ op: 'link', path, target: file.target });
      return;
    }
    const { body, hash, mode } = file;
    if (before?.content && body.length > this.#options.patchAbove) {
      const old = before.content;
      const shortest = Math.min(old.length, body.length);
      let head = 0;
      while (head < shortest && old[head] === body[head]) head += 1;
      let tail = 0;
      while (tail < shortest - head && old[old.length - 1 - tail] === body[body.length - 1 - tail])
        tail += 1;
      const middle = body.subarray(head, body.length - tail);
      batch.changes.push({
        op: 'patch',
        path,
        mode,
        hash,
        size: middle.length,
        base: before.hash,
        head,
        tail,
      });
      batch.bodies.push(middle);
      return;
    }
    batch.changes.push({ op: 'write', path, mode, hash, size: body.length });
    batch.bodies.push(body);
  }

  /** The whole of each of these files, in batches of a few MiB. */
  *whole(paths: string[]): Generator<Batch> {
    let batch: Batch = { changes: [], bodies: [], seenAt: performance.now(), readAt: 0 };
    let bytes = 0;
    for (const path of paths) {
      const file = this.#read(path);
      if (!file) continue;
      this.#push(path, file, batch);
      bytes += file.size;
      if (bytes < 4 << 20 && batch.changes.length < 2000) continue;
      yield batch;
      batch = { changes: [], bodies: [], seenAt: performance.now(), readAt: 0 };
      bytes = 0;
    }
    if (batch.changes.length > 0) yield batch;
  }

  /** Reads again what changed while nothing was connected or watched. */
  refresh() {
    const paths = new Set(this.ignore.list(() => walk(this.root, (at) => this.ignore.never(at))));
    for (const path of this.#known.keys()) if (!paths.has(path)) this.#known.delete(path);
    for (const path of paths) {
      const stat = statOf(join(this.root, path));
      const known = this.#known.get(path);
      if (!stat) this.#known.delete(path);
      else if (known?.size !== stat.size || known.ctimeMs !== stat.ctimeMs) this.#read(path);
    }
  }

  close() {
    clearTimeout(this.#timer);
    this.#watcher.close();
    this.ignore.reset();
  }
}
