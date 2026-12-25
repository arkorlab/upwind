import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type { Properties } from './properties.ts';

/**
 * What an event says about the project a command ran in: which Next.js and React it runs, which of
 * the packages upwind has to work beside it depends on, which of Next.js's routers it uses, and how
 * it is configured — by which of the well-known files that configure it exist, never by anything
 * in them. Every name reported is one of a fixed list; a project's own names never are.
 *
 * The project itself is named by a one-way hash (`projectIdOf`), salted with this machine's random
 * ID, so that runs in the same project can be counted together without any of them saying which
 * project that is — not even to someone who guesses it and hashes the guess.
 *
 * Read synchronously and defensively: a file that is not there or not JSON is a property that is
 * left out, never an error in the command that asked.
 */

/**
 * The public dependencies whose presence, and declared range, an event reports by name: the
 * framework, and the packages whose use decides whether upwind serves a project as it should — its
 * storage and auth, the Workflow SDK, instrumentation, middleware-heavy i18n, Vercel-only features.
 */
const KNOWN_DEPENDENCIES: ReadonlySet<string> = new Set([
  '@prisma/client',
  '@sentry/nextjs',
  '@vercel/analytics',
  'better-auth',
  'drizzle-orm',
  'next',
  'next-intl',
  'prisma',
  'react',
  'react-dom',
  'tailwindcss',
  'typescript',
  'upwind',
  'workflow',
]);

/**
 * upwind's own published packages, by their exact names. Not the scope: a manifest's key can be any
 * name at all — an alias, a `file:` dependency — and one that only begins like upwind's says nothing
 * about whether it is public.
 */
const OWN_PACKAGES: ReadonlySet<string> = new Set([
  '@stayingupwind/adapter',
  '@stayingupwind/auth',
  '@stayingupwind/core',
  '@stayingupwind/runtime',
  '@stayingupwind/sdk',
  'create-upwind',
  'upwind',
]);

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

/**
 * Each in the order it is looked for, since a project may have two and one of them is in effect:
 * Next.js's `CONFIG_FILES` (`shared/lib/constants.ts`), and the adapter's own list
 * (`project-config.ts`). After those, the names a project may expect to work and nothing reads.
 */
const CONFIG_FILES = {
  next: [
    'next.config.js',
    'next.config.mjs',
    'next.config.ts',
    'next.config.mts',
    'next.config.cjs',
  ],
  upwind: [
    'upwind.config.ts',
    'upwind.jsonc',
    'upwind.json',
    'upwind.config.mts',
    'upwind.config.mjs',
    'upwind.config.js',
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
      // A copy of a package patched or built locally can say anything here: a version, or `other`.
      const version = manifest['version'];
      return typeof version === 'string' && isVersion(version) ? version : 'other';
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

/**
 * The `origin` remote of the repository the project is in, from its `.git/config`. Read only to be
 * hashed into the project's ID (`projectIdOf`); never reported, not even in part.
 */
function originOf(projectDir: string): string | undefined {
  for (const at of ancestors(projectDir)) {
    if (!fileIn(at, '.git')) {
      continue;
    }
    let config: string;
    try {
      config = readFileSync(path.join(at, '.git', 'config'), 'utf8');
    } catch {
      // A worktree or a submodule, whose `.git` is a file naming the real one: hashed by its place.
      return undefined;
    }
    const lines = config.split(/\r?\n/u);
    const section = lines.findIndex((line) => line.trim() === '[remote "origin"]');
    const following = section === -1 ? [] : lines.slice(section + 1);
    for (const line of following) {
      const trimmed = line.trim();
      if (trimmed.startsWith('[')) {
        break;
      }
      const [key, ...value] = trimmed.split('=');
      if (key?.trim() === 'url') {
        return value.join('=').trim();
      }
    }
    return undefined;
  }
  return undefined;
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
  return rest.replace(/\.git$/iu, '').toLowerCase();
}

/** The dist-tags public packages publish under; any other tag is somebody's own word. */
const PUBLIC_TAGS: ReadonlySet<string> = new Set([
  'alpha',
  'beta',
  'canary',
  'experimental',
  'latest',
  'next',
  'preview',
  'rc',
  'stable',
]);
const DIGITS = /^\d{1,9}$/u;
/** Major, minor and patch. */
const VERSION_PARTS = 3;
const WILDCARDS: ReadonlySet<string> = new Set(['*', 'X', 'x']);
const OPERATORS: readonly string[] = ['>=', '<=', '>', '<', '=', '^', '~'];
const WHITESPACE = /\s+/u;
/** The longest range reported as itself. */
const MAX_RANGE = 64;

/**
 * `16.5.1`, `16.5.0-canary.3`, `19.x`: a version as public packages publish one. A prerelease is
 * numbers and the words public tags use, and nothing else — `1.0.0-acme-launch` names something.
 */
export function isVersion(text: string): boolean {
  const dash = text.indexOf('-');
  const parts = (dash === -1 ? text : text.slice(0, dash)).split('.');
  if (
    parts.length > VERSION_PARTS ||
    parts.some((part) => !DIGITS.test(part) && !WILDCARDS.has(part))
  ) {
    return false;
  }
  if (dash === -1) {
    return true;
  }
  return text
    .slice(dash + 1)
    .split('.')
    .every((part) => DIGITS.test(part) || PUBLIC_TAGS.has(part));
}

/** One comparator of a range: an operator, if any, and a version or a wildcard. */
function isComparator(token: string): boolean {
  const operator = OPERATORS.find((candidate) => token.startsWith(candidate)) ?? '';
  const rest = token.slice(operator.length);
  const version = rest.startsWith('v') ? rest.slice(1) : rest;
  return WILDCARDS.has(version) || isVersion(version);
}

/** `^19.3.1`, `>=6 <7`, `1 - 2`, `^15 || ^16`: a range made only of versions. */
function isRange(range: string): boolean {
  return range.split('||').every((alternative) => {
    const tokens = alternative
      .trim()
      .split(WHITESPACE)
      .filter((token) => token !== '');
    return tokens.length > 0 && tokens.every((token) => token === '-' || isComparator(token));
  });
}

/**
 * A declared range, where it is one made of versions or a public dist-tag; what kind of thing it is,
 * where it is something else. A `file:`, `link:` or Git dependency names a place, and a tag of the
 * project's own names whatever it was named for: neither is reported as itself.
 */
export function rangeKind(range: string): string {
  if (range.startsWith('workspace:')) return 'workspace';
  if (range.startsWith('catalog:')) return 'catalog';
  if (range.startsWith('npm:')) return 'alias';
  if (['file:', 'link:', 'portal:'].some((prefix) => range.startsWith(prefix))) return 'local';
  if (PUBLIC_TAGS.has(range)) return range;
  return range.length <= MAX_RANGE && isRange(range) ? range : 'other';
}

/** A project's name in events: a salted hash of its repository, or of where it is on this machine. */
export function projectIdOf(projectDir: string, salt: string): string {
  const origin = originOf(projectDir);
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
    .filter((name) => KNOWN_DEPENDENCIES.has(name) || OWN_PACKAGES.has(name))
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
    declared_versions: Object.fromEntries(known.map((name) => [name, rangeKind(all[name] ?? '')])),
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
  const installed = Object.fromEntries(
    INSTALLED.map((name) => [name, installedVersion(projectDir, name)]).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  return {
    project_id: projectIdOf(projectDir, salt),
    next_version: installed['next'],
    react_version: installed['react'],
    installed_versions: installed,
    ...manifestProperties(projectDir),
    ...layoutProperties(projectDir),
    ...workspaceProperties(projectDir),
  };
}
