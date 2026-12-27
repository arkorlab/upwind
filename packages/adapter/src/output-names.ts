import { readFile } from 'node:fs/promises';
import path from 'node:path';

/** Where a build that offers immutable assets writes each content-addressed file's hash. */
const IMMUTABLE_HASHES = 'immutable-static-hashes.json';

interface Named {
  readonly id: string;
  readonly pathname: string;
}

interface Outputs {
  readonly staticFiles: readonly (Named & { readonly immutableHash?: string | undefined })[];
  readonly prerenders: readonly Named[];
}

/**
 * The outputs, named as a POSIX build names them.
 *
 * Next.js builds two kinds of output name with the platform's `path.join` (`handleBuildComplete`,
 * 16.2 to 16.6 canary): a static file's `id` and the part of its `pathname` under
 * `/_next/static`, and a prefetch segment's `id` and `pathname`. A Windows build hands them over
 * `\`-separated — `\index.segments\_tree.segment.rsc`, `/_next/static/\immutable\chunks\a.js` —
 * where every other name, the bundle's schema and the URL a browser asks for all speak `/`. There
 * a `\` is the separator of the machine that built, never part of a name.
 *
 * A segment's `pathname` also went without the base path: Next.js puts it in front of a pathname
 * only when that starts with `/` (`normalizePathnames`), and this one started with `\`. It is given
 * the prefix as a POSIX build has it; its `id`, never prefixed, is not.
 *
 * The same `\` costs the static files their hashes: Next.js asks for each one by the file's `id`,
 * and the hashes are written with `/`. So a file the build hashed, and handed over without one, is
 * given the hash under its `/` name, as a POSIX build gives it — only when the build offers
 * immutable assets at all, as Next.js asks only then.
 *
 * Anywhere `\` is not the separator, the outputs are returned as they are.
 */
export async function posixOutputNames<O extends Outputs>(
  outputs: O,
  build: {
    readonly distDir: string;
    readonly basePath: string;
    readonly supportsImmutableAssets: boolean;
  },
  separator: string = path.sep,
): Promise<O> {
  if (separator !== '\\') return outputs;
  const hashes = build.supportsImmutableAssets ? await immutableHashes(build.distDir) : undefined;
  return {
    ...outputs,
    staticFiles: outputs.staticFiles.map((file: O['staticFiles'][number]) => {
      const named = renamed(file, build.basePath);
      if (named === file || file.immutableHash !== undefined) return named;
      const hash = hashes?.get(named.id);
      return hash === undefined ? named : { ...named, immutableHash: hash };
    }),
    prerenders: outputs.prerenders.map((prerender: O['prerenders'][number]) =>
      renamed(prerender, build.basePath),
    ),
  };
}

/** `output` with its names read with `/`, or `output` itself when neither holds a `\`. */
function renamed<T extends Named>(output: T, basePath: string): T {
  if (!output.id.includes('\\') && !output.pathname.includes('\\')) return output;
  const pathname = slashed(output.pathname);
  return {
    ...output,
    id: slashed(output.id),
    pathname: output.pathname.startsWith('/') ? pathname : prefixed(pathname, basePath),
  };
}

/** `pathname` under the base path, as `normalizePathnames` writes one: no trailing `/` but the root. */
function prefixed(pathname: string, basePath: string): string {
  if (basePath === '') return pathname;
  return `${basePath}${pathname}`.replace(/\/$/u, '') || '/';
}

/**
 * `name` as `path.posix.join` would have built it: `/` for each `\`, and one `/` where joining
 * `/_next/static` to a file named from its root left two.
 */
function slashed(name: string): string {
  return name.replaceAll('\\', '/').replaceAll(/\/{2,}/gu, '/');
}

/** The hashes the build wrote, by each file's `/`-separated `id`; none when it wrote none. */
async function immutableHashes(distDir: string): Promise<ReadonlyMap<string, string> | undefined> {
  let text: string;
  try {
    text = await readFile(path.join(distDir, IMMUTABLE_HASHES), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  return new Map(
    Object.entries(parsed).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}
