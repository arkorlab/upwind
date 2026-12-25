import path from 'node:path';

import { parse as parseJsonc } from 'jsonc-parser';

import { isRecord, readText, recordIn } from './files.ts';
import type { Manager } from './manager.ts';
import { settingsIn } from './pnpm.ts';

/**
 * The version of a package the project is installed at, where it is not installed here yet: read
 * from its lockfile, as an install would then have it, and the range a `catalog:` stands for, from
 * the file that says it. What none of them says is not guessed.
 */

/** A version, and the file that says it, relative to the project. */
export interface Locked {
  readonly version: string;
  readonly from: string;
}

/** Where a package is looked for in a lockfile. */
interface Wanted {
  readonly name: string;
  /** The app from the lockfile's own directory: `.`, `apps/web`. */
  readonly importer: string;
  /** The name of the app's own package. */
  readonly app: string | undefined;
  /** The range the app declares it by. */
  readonly declared: string;
}

/**
 * A key of a block mapping on its line, and what follows it, as pnpm writes its lockfile: `next:`,
 * `'apps/store':`, `version: 16.5.3`. Nothing for a line that is no key.
 */
function yamlKey(
  line: string,
): { readonly indent: number; readonly key: string; readonly value: string } | undefined {
  const written = line.trimStart();
  const [quote = ''] = written;
  const quoted = quote === "'" || quote === '"';
  const end = quoted ? written.indexOf(`${quote}:`, 1) : written.indexOf(':');
  if (end <= 0) {
    return undefined;
  }
  return {
    indent: line.length - written.length,
    key: written.slice(quoted ? 1 : 0, end),
    value: written.slice(end + (quoted ? quote.length : 0) + 1).trim(),
  };
}

/**
 * A version in `pnpm-lock.yaml`: under the app's own entry of `importers`, or, in one written before
 * every lockfile had them, at the top. Read a line at a time and no further than the entry, as such
 * a file is often megabytes long.
 */
export function pnpmLocked(text: string, wanted: Wanted): string | undefined {
  const lists = ['dependencies', 'devDependencies', 'optionalDependencies'];
  const places = new Set(
    lists.flatMap((list) => {
      const at = [list, wanted.name, 'version'].join('\n');
      const own = `importers\n${wanted.importer}\n${at}`;
      return wanted.importer === '.' ? [own, at] : [own];
    }),
  );
  const above: { readonly indent: number; readonly key: string }[] = [];
  for (const line of text.split(/\r?\n/u)) {
    const found = yamlKey(line);
    if (found === undefined) {
      continue;
    }
    while ((above.at(-1)?.indent ?? -1) >= found.indent) {
      above.pop();
    }
    above.push(found);
    if (places.has(above.map(({ key }) => key).join('\n'))) {
      // `16.5.3(react@19.3.1)`: the version, and the peers it was installed beside.
      return /^['"]?(\d[^('"_\s]*)/u.exec(found.value)?.[1];
    }
  }
  return undefined;
}

/** A version in `package-lock.json`: the app's own copy, or the one hoisted to the root. */
export function npmLocked(text: string, wanted: Wanted): string | undefined {
  const packages = recordIn(text)?.['packages'];
  if (!isRecord(packages)) {
    return undefined;
  }
  const hoisted = `node_modules/${wanted.name}`;
  const own = wanted.importer === '.' ? hoisted : `${wanted.importer}/${hoisted}`;
  const found = packages[own] ?? packages[hoisted];
  return isRecord(found) && typeof found['version'] === 'string' ? found['version'] : undefined;
}

/** A version in `bun.lock`: the app's own copy, or the one every package shares. */
export function bunLocked(text: string, wanted: Wanted): string | undefined {
  const value: unknown = parseJsonc(text, [], { allowTrailingComma: true });
  const packages = isRecord(value) ? value['packages'] : undefined;
  if (!isRecord(packages)) {
    return undefined;
  }
  const found = packages[`${wanted.app ?? ''}/${wanted.name}`] ?? packages[wanted.name];
  const [id] = Array.isArray(found) ? (found as unknown[]) : [];
  return typeof id === 'string' ? /@(\d[^@]*)$/u.exec(id)?.[1] : undefined;
}

/**
 * A version in `yarn.lock`, of Yarn 1 or later: the entry the declared range is installed by, or
 * the only one there is of the package.
 */
export function yarnLocked(text: string, wanted: Wanted): string | undefined {
  const versions = new Set<string>();
  let within: readonly string[] = [];
  for (const line of text.split(/\r?\n/u)) {
    if (/^\S.*:$/u.test(line)) {
      within = line
        .slice(0, -1)
        .replaceAll('"', '')
        .split(', ')
        .filter((descriptor) => descriptor.startsWith(`${wanted.name}@`))
        .map((descriptor) => descriptor.slice(wanted.name.length + 1).replace(/^npm:/u, ''));
      continue;
    }
    const version = /^ {2}version:? "?(\d[^"\s]*)"?$/u.exec(line)?.[1];
    if (version !== undefined && within.length > 0) {
      if (within.includes(wanted.declared)) {
        return version;
      }
      versions.add(version);
    }
  }
  const [only] = versions;
  return versions.size === 1 ? only : undefined;
}

const READERS: Readonly<Record<string, (text: string, wanted: Wanted) => string | undefined>> = {
  'pnpm-lock.yaml': pnpmLocked,
  'package-lock.json': npmLocked,
  'bun.lock': bunLocked,
  'yarn.lock': yarnLocked,
};

/** The package as one of `lockfiles` has it installed, the first that says. */
export async function lockedVersion(
  projectDir: string,
  /** Each by its path from the project. */
  lockfiles: readonly string[],
  wanted: Omit<Wanted, 'importer'>,
): Promise<Locked | undefined> {
  for (const file of lockfiles) {
    const reading = READERS[path.basename(file)];
    const text = reading === undefined ? undefined : await readText(path.join(projectDir, file));
    if (reading === undefined || text === undefined) {
      continue;
    }
    const root = path.resolve(projectDir, path.dirname(file));
    const importer = path.relative(root, projectDir).replaceAll('\\', '/') || '.';
    const version = reading(text, { ...wanted, importer });
    if (version !== undefined) {
      return { version, from: file };
    }
  }
  return undefined;
}

/** How a manifest declares what a catalog gives the version of. */
export const CATALOG = 'catalog:';

/** The range a catalog of `settings` gives the package: the default one's, or a named one's. */
function rangeIn(
  settings: Readonly<Record<string, unknown>>,
  catalog: string,
  name: string,
): string | undefined {
  const named = isRecord(settings['catalogs']) ? settings['catalogs'] : {};
  const lists =
    catalog === '' || catalog === 'default'
      ? [settings['catalog'], named['default']]
      : [named[catalog]];
  const ranges = lists.map((list) => (isRecord(list) ? list[name] : undefined));
  return ranges.find((range) => typeof range === 'string');
}

/** The file at a workspace's root a package manager reads its catalogs from: npm has none. */
export const CATALOG_FILES: Readonly<Record<Manager, string | undefined>> = {
  bun: 'package.json',
  npm: undefined,
  pnpm: 'pnpm-workspace.yaml',
  yarn: '.yarnrc.yml',
};

async function catalogsOf(
  root: string,
  manager: Manager,
): Promise<readonly Readonly<Record<string, unknown>>[]> {
  const file = CATALOG_FILES[manager];
  if (file === undefined) {
    return [];
  }
  if (manager === 'bun') {
    const manifest = recordIn(await readText(path.join(root, file))) ?? {};
    return [isRecord(manifest['workspaces']) ? manifest['workspaces'] : {}, manifest];
  }
  const settings = await settingsIn(path.join(root, file));
  return typeof settings === 'string' ? [] : [settings];
}

/**
 * The range a dependency declared as `catalog:` stands for, where the project's own package manager
 * keeps its catalogs: another's, left beside them, says nothing of what is installed. Nothing for a
 * range that is no catalog's, or a catalog nothing defines.
 */
export async function catalogRange(
  root: string,
  manager: Manager,
  name: string,
  declared: string,
): Promise<string | undefined> {
  if (!declared.startsWith(CATALOG)) {
    return undefined;
  }
  const catalog = declared.slice(CATALOG.length).trim();
  const catalogs = await catalogsOf(root, manager);
  for (const settings of catalogs) {
    const range = rangeIn(settings, catalog, name);
    if (range !== undefined) {
      return range;
    }
  }
  return undefined;
}
