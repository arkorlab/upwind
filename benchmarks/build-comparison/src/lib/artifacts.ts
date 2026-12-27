/**
 * Sizes of what a build would put on a host.
 *
 * Two groups of files, named by each target: the code that runs in Workers (JavaScript and the
 * Wasm and data modules beside it), and the static assets served without running it. A target
 * whose deployment is several Workers names each as a part; the totals are over all of them. Each
 * file is also gzipped on its own at zlib's default level, the way Wrangler reports an upload, and
 * the sizes are summed; that is close to, and never smaller than, what one stream over all of them
 * would give.
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

export interface ArtifactFile {
  /** Relative to the application directory. */
  readonly path: string;
  /** What to call it in a report, where the path on disk says nothing (a blob named by its hash). */
  readonly label?: string;
  /** Whether it is JavaScript. Where absent, the file's extension decides. */
  readonly javascript?: boolean;
}

export interface FileSize {
  readonly path: string;
  readonly label: string;
  readonly bytes: number;
  readonly gzipBytes: number;
}

export interface GroupSize {
  readonly files: number;
  readonly bytes: number;
  readonly gzipBytes: number;
  readonly largest: FileSize | undefined;
}

export interface CodeSize extends GroupSize {
  /** JavaScript modules alone. */
  readonly jsBytes: number;
  readonly jsGzipBytes: number;
  /** Everything else uploaded as part of the Worker: Wasm, fonts, manifests and other data. */
  readonly otherBytes: number;
}

export interface WorkerSize extends CodeSize {
  readonly parts: readonly (CodeSize & { readonly label: string })[];
}

export interface ArtifactSizes {
  /** `undefined` for a target that builds no Worker. */
  readonly worker: WorkerSize | undefined;
  readonly assets: GroupSize;
  /** The largest single file across both groups. */
  readonly largestFile: (FileSize & { readonly group: 'worker' | 'assets' }) | undefined;
  /** Groups measured for context and compared with nothing. */
  readonly reference: readonly (GroupSize & { readonly label: string })[];
  readonly notes: readonly string[];
}

export interface WorkerPart {
  readonly label: string;
  readonly files: readonly ArtifactFile[];
}

export interface ArtifactFiles {
  /** `undefined` for a target that builds no Worker. */
  readonly worker: readonly WorkerPart[] | undefined;
  readonly assets: readonly ArtifactFile[];
  readonly reference?: readonly {
    readonly label: string;
    readonly files: readonly ArtifactFile[];
  }[];
  readonly notes?: readonly string[];
}

/** Every regular file under a directory, as paths relative to `root`. A missing directory is empty. */
export async function filesUnder(root: string, directory: string): Promise<ArtifactFile[]> {
  const found: string[] = [];
  const walk = async (current: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return;
      }
      throw error;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        found.push(path.relative(root, full));
      }
    }
  };
  await walk(path.join(root, directory));
  return found.sort().map((file) => ({ path: file }));
}

function isJavaScript(file: ArtifactFile): boolean {
  return file.javascript ?? /\.(?:js|mjs|cjs)$/u.test(file.path);
}

interface Measured extends FileSize {
  readonly javascript: boolean;
}

async function sizeOf(root: string, file: ArtifactFile): Promise<Measured> {
  const absolute = path.join(root, file.path);
  const { size } = await stat(absolute);
  const gzipBytes = zlib.gzipSync(await readFile(absolute)).length;
  return {
    path: file.path,
    label: file.label ?? file.path,
    bytes: size,
    gzipBytes,
    javascript: isJavaScript(file),
  };
}

function summarise(files: readonly Measured[]): GroupSize {
  let largest: FileSize | undefined;
  let bytes = 0;
  let gzipBytes = 0;
  for (const file of files) {
    bytes += file.bytes;
    gzipBytes += file.gzipBytes;
    if (largest === undefined || file.bytes > largest.bytes) {
      largest = {
        path: file.path,
        label: file.label,
        bytes: file.bytes,
        gzipBytes: file.gzipBytes,
      };
    }
  }
  return { files: files.length, bytes, gzipBytes, largest };
}

function summariseCode(files: readonly Measured[]): CodeSize {
  const group = summarise(files);
  const scripts = summarise(files.filter((file) => file.javascript));
  return {
    ...group,
    jsBytes: scripts.bytes,
    jsGzipBytes: scripts.gzipBytes,
    otherBytes: group.bytes - scripts.bytes,
  };
}

function measureAll(root: string, files: readonly ArtifactFile[]): Promise<Measured[]> {
  return Promise.all(files.map((file) => sizeOf(root, file)));
}

export async function measureArtifacts(root: string, files: ArtifactFiles): Promise<ArtifactSizes> {
  const assets = summarise(await measureAll(root, files.assets));
  let worker: WorkerSize | undefined;
  if (files.worker !== undefined) {
    const parts: (CodeSize & { label: string })[] = [];
    const all: Measured[] = [];
    for (const part of files.worker) {
      const measured = await measureAll(root, part.files);
      all.push(...measured);
      parts.push({ label: part.label, ...summariseCode(measured) });
    }
    worker = { ...summariseCode(all), parts };
  }
  const candidates: (FileSize & { group: 'worker' | 'assets' })[] = [];
  if (worker?.largest !== undefined) {
    candidates.push({ ...worker.largest, group: 'worker' });
  }
  if (assets.largest !== undefined) {
    candidates.push({ ...assets.largest, group: 'assets' });
  }
  candidates.sort((a, b) => b.bytes - a.bytes);
  const reference: (GroupSize & { label: string })[] = [];
  for (const group of files.reference ?? []) {
    reference.push({ label: group.label, ...summarise(await measureAll(root, group.files)) });
  }
  return { worker, assets, largestFile: candidates[0], reference, notes: files.notes ?? [] };
}
