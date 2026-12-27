import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

// Positive observations only. Never store paths, environment values, URLs or arbitrary manifest keys.
const FIXTURE = [
  'next',
  'react',
  'react-dom',
  'react-server-dom-webpack',
  'typescript',
  'webpack',
  '@opennextjs/cloudflare',
  'wrangler',
  '@cloudflare/vite-plugin',
  '@vinext/cloudflare',
  '@vitejs/plugin-rsc',
  '@vitejs/plugin-react',
  'vinext',
  'vite',
  'cf',
];
const ALLOWED = [...FIXTURE, '@opennextjs/aws', 'miniflare', 'workerd', 'node'];
const RELEASE = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/u;
export type Versions = Readonly<Record<string, string>>;

export function onlyVersions(input: unknown): Versions {
  const result: Record<string, string> = {};
  if (typeof input === 'object' && input !== null) {
    for (const key of ALLOWED) {
      const version: unknown = Reflect.get(input, key);
      if (typeof version === 'string' && RELEASE.test(version)) result[key] = version;
    }
  }
  return result;
}

const MANIFEST = 'package.json';
const MODULES = 'node_modules';
const MAX_MANIFEST_BYTES = 256_000;

/** pnpm links dependencies beside a real package, including scoped packages. */
function installedManifest(cwd: string, name: string): string {
  const local = path.join(cwd, MODULES, name, MANIFEST);
  if (existsSync(local)) return local;
  const parent = path.dirname(cwd);
  const siblings = path.basename(parent).startsWith('@') ? path.dirname(parent) : parent;
  return path.basename(siblings) === MODULES ? path.join(siblings, name, MANIFEST) : local;
}

/** Follow pnpm links to the package's own dependency tree. Do not import or execute package code. */
function observe(
  versions: Record<string, string>,
  cwd: string | undefined,
  name: string,
): string | undefined {
  if (cwd === undefined) return undefined;
  try {
    const file = realpathSync(installedManifest(cwd, name));
    const info = statSync(file);
    if (!info.isFile() || info.size > MAX_MANIFEST_BYTES) return undefined;
    const json = JSON.parse(readFileSync(file, 'utf8')) as {
      name?: unknown;
      version?: unknown;
    } | null;
    if (json?.name !== name || typeof json.version !== 'string' || !RELEASE.test(json.version))
      return undefined;
    versions[name] = json.version;
    return path.dirname(file);
  } catch {
    // An unsuccessful install or a different package layout may leave no readable version.
    return undefined;
  }
}

export function observedVersions(cwd: string, target: string | undefined): Versions {
  const found: Record<string, string> = { node: process.versions.node };
  for (const key of FIXTURE) observe(found, cwd, key);
  let runtime: string | undefined;
  switch (target ?? '') {
    case 'cloudflare': {
      runtime = path.resolve(import.meta.dirname, '../../../../packages/local');

      break;
    }
    case 'opennext': {
      observe(found, observe(found, cwd, '@opennextjs/cloudflare'), '@opennextjs/aws');
      runtime = observe(found, cwd, 'wrangler');

      break;
    }
    case 'vinext': {
      const plugin = observe(found, cwd, '@cloudflare/vite-plugin');
      runtime = observe(found, plugin, 'wrangler') ?? plugin;

      break;
    }
    default: {
      return onlyVersions(found);
    }
  }
  const miniflare = observe(found, runtime, 'miniflare');
  observe(found, miniflare, 'workerd');
  return onlyVersions(found);
}
