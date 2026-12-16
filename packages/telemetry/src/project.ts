import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type { Properties } from './properties.ts';

/**
 * What an event says about the project a command ran in: which Next.js and React it runs, which of
 * the packages upwind knows of it depends on, which of Next.js's routers it uses, and how it is
 * configured — by the names of the files that configure it, never by anything in them.
 *
 * The project itself is named by a one-way hash (`projectIdOf`), salted with this machine's random
 * ID, so that runs in the same project can be counted together without any of them saying which
 * project that is — not even to someone who guesses it and hashes the guess.
 *
 * Read synchronously and defensively: a file that is not there or not JSON is a property that is
 * left out, never an error in the command that asked.
 */

/** The dependencies whose presence, and declared range, an event reports by name. */
const KNOWN_DEPENDENCIES: ReadonlySet<string> = new Set([
  '@biomejs/biome',
  '@prisma/client',
  '@sentry/nextjs',
  '@vercel/analytics',
  'better-auth',
  'drizzle-orm',
  'eslint',
  'next',
  'next-intl',
  'oxlint',
  'prisma',
  'react',
  'react-dom',
  'tailwindcss',
  'typescript',
  'upwind',
  'workflow',
  'zod',
]);

/** Every package of upwind's own is reported, whatever it is: they are this project's. */
const OWN_SCOPE = '@stayingupwind/';

/** The packages whose installed version is looked up, not only the range a manifest asks for. */
const INSTALLED: readonly string[] = [
  'next',
  'react',
  'react-dom',
  'typescript',
  '@stayingupwind/adapter',
  '@stayingupwind/sdk',
  '@stayingupwind/auth',
];

const LOCKFILES: readonly (readonly [string, string])[] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['package-lock.json', 'npm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['npm-shrinkwrap.json', 'npm'],
];

const CONFIG_FILES = {
  next: [
    'next.config.ts',
    'next.config.mts',
    'next.config.mjs',
    'next.config.js',
    'next.config.cjs',
  ],
  upwind: [
    'upwind.config.ts',
    'upwind.config.mts',
    'upwind.config.mjs',
    'upwind.config.js',
    'upwind.jsonc',
    'upwind.json',
  ],
  middleware: [
    'middleware.ts',
    'middleware.js',
    'proxy.ts',
    'proxy.js',
    'src/middleware.ts',
    'src/middleware.js',
    'src/proxy.ts',
    'src/proxy.js',
  ],
  instrumentation: [
    'instrumentation.ts',
    'instrumentation.js',
    'src/instrumentation.ts',
    'src/instrumentation.js',
  ],
} as const;

const ENV_FILES: readonly string[] = [
  '.env',
  '.env.local',
  '.env.development',
  '.env.development.local',
  '.env.production',
  '.env.production.local',
  '.dev.vars',
];

/** How far up a lockfile or a repository is looked for before giving up. */
const MAX_ANCESTORS = 12;
/** How many hex digits of a hash name a project: 128 bits, more than enough to tell projects apart. */
const PROJECT_ID_LENGTH = 32;
const PACKAGE_JSON = 'package.json';

function readJson(file: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function fileIn(directory: string, name: string): boolean {
  return existsSync(path.join(directory, name));
}

function firstOf(directory: string, names: readonly string[]): string | undefined {
  return names.find((name) => fileIn(directory, name));
}

/** The directory and each one above it, up to the filesystem's root or `MAX_ANCESTORS`. */
function* ancestors(directory: string): Generator<string> {
  let at = path.resolve(directory);
  for (let depth = 0; depth < MAX_ANCESTORS; depth++) {
    yield at;
    const up = path.dirname(at);
    if (up === at) {
      return;
    }
    at = up;
  }
}

/** The version of a package as the project resolves it: the nearest `node_modules` that holds it. */
export function installedVersion(projectDir: string, name: string): string | undefined {
  for (const at of ancestors(projectDir)) {
    const manifest = readJson(path.join(at, 'node_modules', name, PACKAGE_JSON));
    if (manifest !== undefined) {
      return typeof manifest['version'] === 'string' ? manifest['version'] : undefined;
    }
  }
  return undefined;
}

function dependencyTable(manifest: Record<string, unknown>, field: string): Record<string, string> {
  const table = manifest[field];
  if (typeof table !== 'object' || table === null) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(table).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** The `origin` remote of the repository the project is in, from its `.git/config`. */
function originOf(projectDir: string): { readonly url: string | undefined; readonly git: boolean } {
  for (const at of ancestors(projectDir)) {
    if (!fileIn(at, '.git')) {
      continue;
    }
    let config: string;
    try {
      config = readFileSync(path.join(at, '.git', 'config'), 'utf8');
    } catch {
      // A worktree or a submodule, whose `.git` is a file naming the real one. A repository still.
      return { url: undefined, git: true };
    }
    const lines = config.split(/\r?\n/u);
    const section = lines.findIndex((line) => line.trim() === '[remote "origin"]');
    if (section === -1) {
      return { url: undefined, git: true };
    }
    const following = lines.slice(section + 1);
    for (const line of following) {
      const trimmed = line.trim();
      if (trimmed.startsWith('[')) {
        break;
      }
      const [key, ...value] = trimmed.split('=');
      if (key?.trim() === 'url') {
        return { url: value.join('=').trim(), git: true };
      }
    }
    return { url: undefined, git: true };
  }
  return { url: undefined, git: false };
}

/**
 * A remote's URL as the same repository is named however it was cloned: no credentials, no scheme,
 * no `.git`, and `git@host:owner/name` read as `host/owner/name`.
 */
export function normalizeRemote(url: string): string {
  let rest = url.trim();
  const scheme = rest.indexOf('://');
  if (scheme !== -1) {
    rest = rest.slice(scheme + '://'.length);
  }
  const at = rest.lastIndexOf('@');
  if (at !== -1) {
    rest = rest.slice(at + 1);
  }
  if (scheme === -1) {
    // scp-like syntax: `host:owner/name`.
    rest = rest.replace(':', '/');
  }
  while (rest.endsWith('/')) {
    rest = rest.slice(0, -1);
  }
  if (rest.endsWith('.git')) {
    rest = rest.slice(0, -'.git'.length);
  }
  return rest.toLowerCase();
}

/** The public hosts a repository is named by; any other is `other`, since its name is someone's. */
const PUBLIC_GIT_HOSTS: ReadonlySet<string> = new Set([
  'bitbucket.org',
  'codeberg.org',
  'dev.azure.com',
  'github.com',
  'gitlab.com',
  'ssh.dev.azure.com',
]);

function gitHostOf(url: string): string {
  const [host = ''] = normalizeRemote(url).split('/', 1);
  return PUBLIC_GIT_HOSTS.has(host) ? host : 'other';
}

/** A project's name in events: a salted hash of its repository, or of where it is on this machine. */
export function projectIdOf(projectDir: string, salt: string): string {
  const origin = originOf(projectDir).url;
  const raw = origin === undefined ? path.resolve(projectDir) : normalizeRemote(origin);
  return createHash('sha256').update(`${salt}:${raw}`).digest('hex').slice(0, PROJECT_ID_LENGTH);
}

function manifestProperties(projectDir: string): Properties {
  const manifest = readJson(path.join(projectDir, PACKAGE_JSON));
  if (manifest === undefined) {
    return { has_package_json: false };
  }
  const dependencies = dependencyTable(manifest, 'dependencies');
  const devDependencies = dependencyTable(manifest, 'devDependencies');
  const all = { ...devDependencies, ...dependencies };
  const known = Object.keys(all)
    .filter((name) => KNOWN_DEPENDENCIES.has(name) || name.startsWith(OWN_SCOPE))
    .toSorted((a, b) => a.localeCompare(b));
  const scripts = manifest['scripts'];
  const scriptValues =
    typeof scripts === 'object' && scripts !== null
      ? Object.values(scripts).filter((value): value is string => typeof value === 'string')
      : [];
  return {
    has_package_json: true,
    module_type: manifest['type'] === 'module' ? 'module' : 'commonjs',
    dependency_count: Object.keys(dependencies).length,
    dev_dependency_count: Object.keys(devDependencies).length,
    known_dependencies: known,
    declared_versions: Object.fromEntries(known.map((name) => [name, all[name]])),
    has_workspaces: manifest['workspaces'] !== undefined,
    // Whether the project's own scripts run upwind, or Next.js directly, for which commands.
    scripts_use_upwind: scriptValues.some((value) => /\bupwind\b/u.test(value)),
    scripts_use_next: scriptValues.some((value) => /\bnext\s/u.test(value)),
  };
}

function layoutProperties(projectDir: string): Properties {
  const srcDir = fileIn(projectDir, 'src');
  return {
    has_src_dir: srcDir,
    has_app_router: fileIn(projectDir, 'app') || (srcDir && fileIn(projectDir, 'src/app')),
    has_pages_router: fileIn(projectDir, 'pages') || (srcDir && fileIn(projectDir, 'src/pages')),
    has_public_dir: fileIn(projectDir, 'public'),
    next_config: firstOf(projectDir, CONFIG_FILES.next),
    upwind_config: firstOf(projectDir, CONFIG_FILES.upwind),
    middleware_file: firstOf(projectDir, CONFIG_FILES.middleware),
    instrumentation_file: firstOf(projectDir, CONFIG_FILES.instrumentation),
    has_tsconfig: fileIn(projectDir, 'tsconfig.json'),
    has_vercel_json: fileIn(projectDir, 'vercel.json'),
    has_wrangler_config:
      fileIn(projectDir, 'wrangler.toml') ||
      fileIn(projectDir, 'wrangler.json') ||
      fileIn(projectDir, 'wrangler.jsonc'),
    has_agents_md: fileIn(projectDir, 'AGENTS.md'),
    has_claude_md: fileIn(projectDir, 'CLAUDE.md'),
    has_dockerfile: fileIn(projectDir, 'Dockerfile'),
    env_files: ENV_FILES.filter((name) => fileIn(projectDir, name)),
    has_built_bundle: fileIn(projectDir, '.arkor/bundle.json'),
    has_native_artifact: fileIn(projectDir, '.arkor/node/manifest.json'),
  };
}

function workspaceProperties(projectDir: string): Properties {
  let lockfile: string | undefined;
  let lockfileDepth: number | undefined;
  let monorepo = false;
  let depth = 0;
  for (const at of ancestors(projectDir)) {
    if (lockfile === undefined) {
      const found = LOCKFILES.find(([name]) => fileIn(at, name));
      if (found !== undefined) {
        lockfile = found[1];
        lockfileDepth = depth;
      }
    }
    if (
      depth > 0 &&
      (fileIn(at, 'pnpm-workspace.yaml') ||
        fileIn(at, 'turbo.json') ||
        fileIn(at, 'nx.json') ||
        readJson(path.join(at, PACKAGE_JSON))?.['workspaces'] !== undefined)
    ) {
      monorepo = true;
    }
    if (fileIn(at, '.git')) {
      break;
    }
    depth += 1;
  }
  return { lockfile, lockfile_depth: lockfileDepth, in_monorepo: monorepo };
}

/** Everything an event says about the project in `projectDir`. */
export function projectProperties(projectDir: string, salt: string): Properties {
  const origin = originOf(projectDir);
  const installed = Object.fromEntries(
    INSTALLED.map((name) => [name, installedVersion(projectDir, name)]).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  return {
    project_id: projectIdOf(projectDir, salt),
    in_git_repository: origin.git,
    has_git_remote: origin.url !== undefined,
    git_host: origin.url === undefined ? undefined : gitHostOf(origin.url),
    next_version: installed['next'],
    react_version: installed['react'],
    installed_versions: installed,
    ...manifestProperties(projectDir),
    ...layoutProperties(projectDir),
    ...workspaceProperties(projectDir),
  };
}
