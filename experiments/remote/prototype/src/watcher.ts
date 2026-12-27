import { type FSWatcher, readdirSync, watch } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * Names the paths that changed, as soon as the system says so and without a delay of its own.
 *
 * macOS and Windows watch a tree with one handle. Linux has no such thing: Node.js imitates it there
 * with a watch for every file, so this watches directories instead, which is what inotify is good at.
 */
export class Watcher {
  readonly #root: string;
  readonly #skip: (path: string) => boolean;
  readonly #changed: (path: string) => void;
  readonly #watches = new Map<string, FSWatcher>();

  constructor(root: string, skip: (path: string) => boolean, changed: (path: string) => void) {
    this.#root = root;
    this.#skip = skip;
    this.#changed = changed;
    if (process.platform === 'linux') this.#directory('');
    else {
      const all = watch(root, { recursive: true }, (_, name) => {
        if (name) this.#report(name.split(sep).join('/'));
      });
      this.#watches.set('', all);
    }
  }

  get count() {
    return this.#watches.size;
  }

  #report(path: string) {
    if (path !== '' && !this.#skip(path)) this.#changed(path);
  }

  #directory(path: string) {
    if (this.#watches.has(path)) return;
    let handle: FSWatcher;
    try {
      handle = watch(join(this.#root, path), (_, name) => {
        if (name) this.#report(path === '' ? name : `${path}/${name}`);
      });
    } catch {
      return;
    }
    handle.on('error', () => this.forget(path));
    this.#watches.set(path, handle);
    for (const entry of readdirSync(join(this.#root, path), { withFileTypes: true })) {
      const child = path === '' ? entry.name : `${path}/${entry.name}`;
      if (entry.isDirectory() && !this.#skip(child)) this.#directory(child);
    }
  }

  /** A directory appeared. Watched before it is read, so a file made meanwhile is not missed. */
  add(path: string) {
    if (process.platform === 'linux') this.#directory(path);
  }

  forget(path: string) {
    if (process.platform !== 'linux') return;
    for (const [watched, handle] of this.#watches) {
      if (watched !== path && !watched.startsWith(`${path}/`)) continue;
      handle.close();
      this.#watches.delete(watched);
    }
  }

  close() {
    for (const handle of this.#watches.values()) handle.close();
    this.#watches.clear();
  }
}

export function walk(root: string, skip: (path: string) => boolean, from = root): string[] {
  return readdirSync(from, { withFileTypes: true }).flatMap((entry) => {
    const full = join(from, entry.name);
    const path = relative(root, full).split(sep).join('/');
    if (skip(path)) return [];
    return entry.isDirectory() ? walk(root, skip, full) : [path];
  });
}
