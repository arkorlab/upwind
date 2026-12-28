import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';

import { AuditError } from './dependencies.ts';

/** An external build's files live here in the Function, never above `/bundle`. */
export const EXTERNAL_BUILD_DIR = '.upwind-build';
export const BUNDLE_ROOT = '/bundle';
/** What stands for each `..` between the project and a package installed above it. */
const PARENT_DIR = '.upwind-parent';

/** `file` beneath `dir`; unlike a module name, an empty relative path names the root itself. */
export function beneath(dir: string, file: string): string | undefined {
  const relative = path.relative(dir, file);
  return relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
    ? undefined
    : relative;
}

function posix(file: string): string {
  return file.split(path.sep).join('/');
}

function overlaps(a: string, b: string): boolean {
  return beneath(a, b) !== undefined || beneath(b, a) !== undefined;
}

function refuseAncestor(projectDir: string, distDir: string): void {
  if (beneath(distDir, projectDir) !== undefined) {
    throw new AuditError(
      `@stayingupwind/adapter: distDir must not be the project directory or an ancestor of it: ${distDir}`,
    );
  }
}

/** The project's directory whose files the deployment serves: those Next.js's own server sends. */
export const PUBLIC_DIR = 'public';

/** The path `file` really has, its case included; what of it does not exist yet is kept as given. */
export function realPath(file: string): string {
  try {
    return realpathSync.native(file);
  } catch {
    const parent = path.dirname(file);
    return parent === file ? file : path.join(realPath(parent), path.basename(file));
  }
}

/**
 * Refuse a build written where its files would be served: in `public/`, however the two are spelled
 * or linked. The files there are served, so the build's own would be: its server code, and the keys
 * Server Actions are encrypted and draft mode is signed with (GHSA-rq6j-fh97-5944). Next.js refuses
 * `public` as it is spelled, and from 16.5.2 wherever the path resolves to it.
 *
 * Not the legacy `static/`, which Next.js refuses with it: a deployment serves nothing from there.
 */
export function refusePublicDistDir(projectDir: string, distDir: string): void {
  const publicDir = path.join(path.resolve(projectDir), PUBLIC_DIR);
  const dist = path.resolve(projectDir, distDir);
  if (
    beneath(publicDir, dist) !== undefined ||
    beneath(realPath(publicDir), realPath(dist)) !== undefined
  ) {
    throw new AuditError(
      `@stayingupwind/adapter: distDir must not be ${PUBLIC_DIR}/ or inside it, whose files are served: the build's server code and its keys would be public. Set distDir to a directory outside ${PUBLIC_DIR}/, and remove from ${PUBLIC_DIR}/ what an earlier build wrote there: ${dist}`,
    );
  }
}

/**
 * The files of a build that hold its keys: the one Server Actions are encrypted with, in the
 * manifest of them and in the build's cache, and draft mode's, likewise, which newer releases also
 * write to a file of their own (`server/preview-props.json`: 16.5.3 does, 16.2.0 does not). Both are
 * in `middleware-manifest.json` too, in the environment of each function on the edge runtime, and
 * Turbopack writes one beside each of those functions as well.
 *
 * A bundler's cache in the build has been given them as well, under names that say nothing
 * (webpack's `index.pack`). It is never without the files above, and they refuse the build.
 */
const KEY_FILES: ReadonlySet<string> = new Set([
  '.previewinfo',
  '.rscinfo',
  'middleware-manifest.json',
  'prerender-manifest.json',
  'preview-props.json',
  'server-reference-manifest.js',
  'server-reference-manifest.json',
]);

/**
 * Refuse to serve a file of a build that holds its keys, wherever it came from: a build that an
 * earlier `distDir` left in `public/`, or a link there into this one, whatever the link is called.
 */
export function refuseKeyFile(file: string): void {
  if ([file, realPath(file)].some((name) => KEY_FILES.has(path.basename(name)))) {
    throw new AuditError(
      `@stayingupwind/adapter: ${file} is private output of \`next build\`, which holds the build's keys, and would be served. Remove the build it belongs to from ${PUBLIC_DIR}/`,
    );
  }
}

export interface BuildPaths {
  readonly external: boolean;
  /** Relative to the Function's project root, rather than to the build machine's project. */
  readonly runtimeDistDir: string;
  /** A data module's name, or undefined outside both the project and its build output. */
  moduleName(file: string): string | undefined;
  /** The path at which the Function reads such a module. */
  runtimePath(file: string): string | undefined;
  /**
   * The name of a package's file: its path in the project, or where a package is installed above it,
   * as the root of a workspace has them, its path from there. Undefined only on another drive.
   */
  packageFile(file: string): string | undefined;
  /** The path at which the Function reads that file, and the package is told it is. */
  runtimePackagePath(file: string): string | undefined;
  /** An external build may not smuggle a file outside its own root through a symlink. */
  assertDataFile(file: string): void;
}

/**
 * Physical build paths stay physical for the bundler. Only data module names change: an output
 * beside a workspace package is mounted under a reserved, legal name in the Function's VFS.
 * In-project builds retain their existing names exactly.
 */
export function buildPaths(projectDir: string, distDir: string): BuildPaths {
  const project = path.resolve(projectDir);
  const dist = path.resolve(distDir);
  refuseAncestor(project, dist);
  const relativeDist = beneath(project, dist);
  const external = relativeDist === undefined;
  const runtimeDistDir = external ? EXTERNAL_BUILD_DIR : posix(relativeDist);
  let realDist: string | undefined;
  function moduleName(file: string): string | undefined {
    const built = beneath(dist, file);
    if (built !== undefined) {
      return path.posix.join(runtimeDistDir, posix(built));
    }
    const relative = beneath(project, file);
    if (relative === undefined || relative === '') return undefined;
    const name = posix(relative);
    if (external && (name === EXTERNAL_BUILD_DIR || name.startsWith(`${EXTERNAL_BUILD_DIR}/`))) {
      throw new AuditError(`@stayingupwind/adapter: ${EXTERNAL_BUILD_DIR} is reserved for distDir`);
    }
    return name;
  }
  function packageFile(file: string): string | undefined {
    const relative = path.relative(project, file);
    return path.isAbsolute(relative)
      ? undefined
      : (moduleName(file) ?? posix(relative).replaceAll('../', () => `${PARENT_DIR}/`));
  }
  return {
    external,
    runtimeDistDir,
    moduleName,
    packageFile,
    runtimePackagePath(file) {
      const name = packageFile(file);
      return name === undefined ? undefined : `${BUNDLE_ROOT}/${name}`;
    },
    runtimePath(file) {
      const name = moduleName(file);
      return name === undefined ? undefined : `${BUNDLE_ROOT}/${name}`;
    },
    assertDataFile(file) {
      if (!external || beneath(dist, file) === undefined) return;
      realDist ??= realpathSync(dist);
      if (beneath(realDist, realpathSync(file)) === undefined) {
        throw new AuditError(
          `@stayingupwind/adapter: a data file escapes the external distDir through a symlink: ${file}`,
        );
      }
    },
  };
}

/** Checked before clearing the adapter's staging directory or reading any external data. */
export function assertBuildPaths(projectDir: string, distDir: string, outDir: string): void {
  const paths = buildPaths(projectDir, distDir);
  refusePublicDistDir(projectDir, distDir);
  if (overlaps(path.resolve(distDir), path.resolve(outDir))) {
    throw new AuditError('@stayingupwind/adapter: distDir overlaps the adapter output directory');
  }
  const realProject = realpathSync(projectDir);
  const realDist = realpathSync(distDir);
  refuseAncestor(realProject, realDist);
  const realOut = existsSync(outDir)
    ? realpathSync(outDir)
    : path.join(realProject, path.relative(projectDir, outDir));
  if (overlaps(realDist, realOut)) {
    throw new AuditError('@stayingupwind/adapter: distDir overlaps the adapter output directory');
  }
  if (paths.external && existsSync(path.join(projectDir, EXTERNAL_BUILD_DIR))) {
    throw new AuditError(`@stayingupwind/adapter: ${EXTERNAL_BUILD_DIR} is reserved for distDir`);
  }
}
