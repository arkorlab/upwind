import type { Dirent } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import {
  type Entrypoint,
  nodeArtifactPathSchema,
  type PythonFunctionsSpec,
} from '@stayingupwind/core/bundle';
import { pythonEntryId } from '@stayingupwind/core/paas/python';

import type { BlobStore } from './blobs.ts';
import type { BuildContext } from './collect.ts';
import { adapterRoot } from './native/adapter-root.ts';
import {
  archivedSize,
  NODE_ARCHIVE_LIMITS,
  type NodeArchiveFile,
  nodeArtifactArchive,
} from './node-archive.ts';
import {
  dependencyManifestFor,
  dynamicSegment,
  findPythonFunctions,
  type PythonFunctionFile,
  pythonVersionFor,
  readNamed,
} from './python-functions.ts';

/**
 * The directory of the artifact the server and its table of functions are in, beside the project's
 * own files: a project's directory of that name is left out, so it is always the adapter's.
 */
const SERVER_DIRECTORY = '.upwind-python';
const SERVER = `${SERVER_DIRECTORY}/server.py`;

interface Pathnamed {
  readonly pathname: string;
}

/**
 * What the artifact leaves out of the project, as Vercel's Python builder leaves it out of a
 * function: version control (Git, as Vercel does, and Mercurial, Subversion and Bazaar, whose
 * settings may hold credentials), what a build or a package manager made, virtual environments and
 * caches, and Node.js lockfiles; the local `.env` files the Vercel CLI never uploads; the local
 * storage and secrets `upwind dev` and `upwind build` keep in `.upwind/`; and the adapter's own
 * output.
 */
const LEFT_OUT_DIRECTORIES: ReadonlySet<string> = new Set([
  '.bzr',
  '.git',
  '.hg',
  '.mypy_cache',
  '.next',
  '.nuxt',
  '.pnpm-store',
  '.ruff_cache',
  '.svn',
  '.upwind',
  '.venv',
  '.vercel',
  '__pycache__',
  'node_modules',
  SERVER_DIRECTORY,
  'venv',
]);
/** The project's own `public/`, which the edge serves; a `public/` deeper down is the project's. */
const LEFT_OUT_AT_ROOT: ReadonlySet<string> = new Set(['public']);
const LEFT_OUT_FILES: ReadonlySet<string> = new Set([
  '.env.local',
  '.gitignore',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
]);
const LOCAL_ENV = /^\.env\..+\.local$/u;
/** Any of a file's execute permissions: the artifact keeps the file executable. */
const EXECUTABLE_BITS = 0o111;

/** A build's Python Functions: the routes they add, and what answers them. */
export interface PythonBuild {
  readonly entrypoints: readonly Entrypoint[];
  readonly spec: PythonFunctionsSpec;
}

function fail(message: string): never {
  throw new Error(`@stayingupwind/adapter: ${message}`);
}

/** The one answer every function gives, or a build error that names the functions that differ. */
function agreed<T>(
  functions: readonly PythonFunctionFile[],
  answers: readonly T[],
  what: string,
  shown: (answer: T) => string,
): T {
  const [first] = answers;
  const differs = answers.findIndex((answer) => shown(answer) !== shown(first as T));
  if (differs !== -1) {
    fail(
      `Python Functions run in one environment, and ${functions[0]?.file ?? ''} and ${functions[differs]?.file ?? ''} ask for different ${what} (${shown(first as T)}, ${shown(answers[differs] as T)}). Give them one.`,
    );
  }
  return first as T;
}

/** Whether a directory entry is a file the artifact carries (`LEFT_OUT_FILES`). */
function carriedFile(entry: Dirent): boolean {
  // A link may lead out of the project; only the project's own files travel.
  return (
    entry.isFile() &&
    !LEFT_OUT_FILES.has(entry.name) &&
    !LOCAL_ENV.test(entry.name) &&
    !entry.name.endsWith('.pyc')
  );
}

/**
 * Counts the files the artifact carries as they are found, against the archive's limits: a project
 * too large for it fails before its files are read, not once they all are.
 */
function archiveBudget(): (name: string, size: number) => void {
  let files = 0;
  let bytes = 0;
  return (name, size) => {
    files += 1;
    bytes += archivedSize(name, size);
    if (files > NODE_ARCHIVE_LIMITS.files || bytes > NODE_ARCHIVE_LIMITS.bytes) {
      fail(
        `the project's files, up to ${name}, are more than the Python Functions' artifact carries (${NODE_ARCHIVE_LIMITS.files} files, ${NODE_ARCHIVE_LIMITS.bytes} bytes before compression). Move what the functions do not read out of the project.`,
      );
    }
  };
}

/** The project's files the artifact carries, by their path in it (`LEFT_OUT_DIRECTORIES`). */
async function projectFiles(
  projectDir: string,
  distDir: string,
  outDir: string,
): Promise<NodeArchiveFile[]> {
  const files: NodeArchiveFile[] = [];
  const skippedDirectories = new Set([path.resolve(distDir), path.resolve(outDir)]);
  const count = archiveBudget();
  async function visit(relative: string): Promise<void> {
    const directory = path.join(projectDir, relative);
    const entries = await readNamed(relative, readdir(directory, { withFileTypes: true }));
    for (const entry of entries) {
      const name = relative === '' ? entry.name : `${relative}/${entry.name}`;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        const leftOut =
          LEFT_OUT_DIRECTORIES.has(entry.name) ||
          (relative === '' && LEFT_OUT_AT_ROOT.has(entry.name)) ||
          skippedDirectories.has(absolute);
        if (!leftOut) await visit(name);
      } else if (carriedFile(entry)) {
        const { mode, size } = await readNamed(name, stat(absolute));
        count(name, size);
        // A script or a binary a function runs (`subprocess`) stays executable, as in the project.
        // eslint-disable-next-line no-bitwise -- POSIX execute permission bits are the file's mode.
        const executable = (mode & EXECUTABLE_BITS) !== 0;
        files.push({ name, bytes: await readFile(absolute), ...(executable && { executable }) });
      }
    }
  }
  await visit('');
  return files;
}

/** Refuses a file the bundle has to name, a function's or its manifest, by a path it does not take. */
function assertNamed(file: string): void {
  if (nodeArtifactPathSchema.safeParse(file).success) return;
  fail(
    `${JSON.stringify(file)}: the path of a Python Function, or of its dependency manifest, has at most 240 characters, and no colon, backslash or control character. Rename it.`,
  );
}

/** Python Functions refuse what they cannot answer yet, at the build, where the file is named. */
function refuseUnsupported(functions: readonly PythonFunctionFile[], basePath: string): void {
  for (const { file } of functions) {
    const segment = dynamicSegment(file);
    if (segment !== undefined) {
      fail(
        `${file}: a Python Function with a dynamic segment (${segment}) is not supported yet. Read the segment from the URL in a function of a fixed path instead.`,
      );
    }
    assertNamed(file);
  }
  if (basePath !== '') {
    fail(
      `Python Functions (${functions[0]?.file ?? ''}) cannot be used with \`basePath\` ("${basePath}") yet`,
    );
  }
}

/** A dependency manifest as a build error names it. */
function shownManifest(manifest = 'none'): string {
  return manifest;
}

/** The one environment every function runs in: its Python version and its dependency manifest. */
async function environmentOf(
  projectDir: string,
  functions: readonly PythonFunctionFile[],
): Promise<Pick<PythonFunctionsSpec, 'dependencies' | 'version'>> {
  const versions = await Promise.all(
    functions.map((each) => pythonVersionFor(projectDir, each.file)),
  );
  const warnings = new Set(versions.map((each) => each.warning));
  for (const warning of warnings) {
    if (warning !== undefined) console.warn(`@stayingupwind/adapter: ${warning}`);
  }
  const { version } = agreed(functions, versions, 'Python versions', (each) => each.version);
  const manifests = await Promise.all(
    functions.map((each) => dependencyManifestFor(projectDir, each.file)),
  );
  const dependencies = agreed(functions, manifests, 'dependency manifests', shownManifest);
  if (dependencies !== undefined) assertNamed(dependencies);
  return { version, ...(dependencies !== undefined && { dependencies }) };
}

/** Each function's routes, and the table from each route to the file that answers it. */
function routesOf(functions: readonly PythonFunctionFile[]): {
  readonly entrypoints: Entrypoint[];
  readonly entries: Record<string, string>;
} {
  const entries: Record<string, string> = {};
  const entrypoints: Entrypoint[] = [];
  for (const { file, pathnames } of functions) {
    for (const pathname of pathnames) {
      // `api/x.py` and `api/x/index.py` both answer `/api/x`.
      const other = entries[pathname];
      if (other !== undefined)
        fail(`${other} and ${file} both answer ${pathname}. Keep one of them.`);
      entries[pathname] = file;
      entrypoints.push({
        id: pythonEntryId(pathname),
        kind: 'app-route',
        pathname,
        runtime: 'python',
      });
    }
  }
  return { entrypoints, entries };
}

/** The artifact's files: the project's, the server, and the server's table of functions. */
async function artifactFiles(
  ctx: PythonProject,
  outDir: string,
  entries: Readonly<Record<string, string>>,
  dependencies: string | undefined,
): Promise<NodeArchiveFile[]> {
  const server = await readFile(path.join(await adapterRoot(), 'src', 'python', 'server.py'));
  const table = Object.fromEntries(
    Object.entries(entries).map(([pathname, file]) => [pathname, { file }]),
  );
  const files = await projectFiles(ctx.projectDir, ctx.distDir, outDir);
  const carried = new Set(files.map((file) => file.name));
  const missing = Object.values(entries).find((file) => !carried.has(file));
  if (missing !== undefined) {
    fail(
      `${missing} is in a directory the Python Functions' artifact leaves out (${[...LEFT_OUT_DIRECTORIES].join(', ')}). Move it.`,
    );
  }
  // The host installs from the manifest by its path in the artifact, which carries no link.
  if (dependencies !== undefined && !carried.has(dependencies)) {
    fail(
      `${dependencies}, the Python Functions' dependency manifest, is a link, and their artifact carries only the project's own files. Put the file itself there.`,
    );
  }
  return [
    ...files,
    { name: SERVER, bytes: server },
    {
      name: `${SERVER_DIRECTORY}/entries.json`,
      bytes: new TextEncoder().encode(`${JSON.stringify({ entries: table }, null, 2)}\n`),
    },
  ];
}

/** What of a build the Python Functions are read from. */
type PythonProject = Pick<BuildContext, 'distDir' | 'projectDir'> & {
  readonly config: Pick<BuildContext['config'], 'basePath'>;
};

/**
 * The build's Python Functions (`python-functions.ts`), with the artifact a host builds their
 * container from in the blob store; none for a project without one. Every function shares one
 * environment, so they must agree on the Python version and the dependency manifest.
 */
export async function pythonBuildOf(
  ctx: PythonProject,
  options: { readonly outDir: string; readonly exported: boolean; readonly blobs: BlobStore },
): Promise<PythonBuild | undefined> {
  const functions = await findPythonFunctions(ctx.projectDir);
  if (functions.length === 0) return undefined;
  if (options.exported) {
    fail(
      `Python Functions (${functions[0]?.file ?? ''}) need a server, and a static export (\`output: 'export'\`) has none`,
    );
  }
  refuseUnsupported(functions, ctx.config.basePath);
  const environment = await environmentOf(ctx.projectDir, functions);
  const { entrypoints, entries } = routesOf(functions);
  const archive = nodeArtifactArchive(
    await artifactFiles(ctx, options.outDir, entries, environment.dependencies),
  );
  const artifact = await options.blobs.put(archive, 'application/gzip');
  return { entrypoints, spec: { artifact, ...environment, server: SERVER, entries } };
}

/**
 * The manifest's entrypoints, with the Python Functions' routes, which take a path no route of the
 * application's, page of its build or file it ships may have: which of them a request would reach
 * would depend on where it is answered.
 */
export function withPythonRoutes(
  entrypoints: readonly Entrypoint[],
  python: PythonBuild | undefined,
  taken: { readonly prerenders: readonly Pathnamed[]; readonly files: readonly Pathnamed[] },
): Entrypoint[] {
  if (python === undefined) return [...entrypoints];
  const pathnames = new Set(python.entrypoints.map((entry) => entry.pathname));
  const named = [...entrypoints, ...taken.prerenders, ...taken.files];
  const collision = named.find((each) => pathnames.has(each.pathname));
  if (collision !== undefined) {
    fail(
      `${python.spec.entries[collision.pathname] ?? ''} answers ${collision.pathname}, which the application answers too. Keep one of them.`,
    );
  }
  return [...entrypoints, ...python.entrypoints];
}

/** The node target runs no Python Functions: a build with one says so rather than drop it. */
export async function refusePythonOnNode(projectDir: string): Promise<void> {
  const [first] = await findPythonFunctions(projectDir);
  if (first !== undefined) {
    fail(`Python Functions (${first.file}) require the cloudflare target`);
  }
}
