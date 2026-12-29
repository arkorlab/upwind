/**
 * Writes each application under test and installs its dependencies.
 *
 *   node src/prepare.ts [--work-dir <dir>] [--fixtures core,cache-components] [--targets next,upwind,opennext,vinext]
 *                       [--upwind-tarballs <dir>] [--versions upwind@0.10.0,vite@8.4.6]
 *
 * For every fixture and target: an empty `<work>/<fixture>/<target>`, the fixture copied into it,
 * the target's overlay copied over that, and `pnpm install --frozen-lockfile` against the lockfile
 * the overlay (or, for plain Next.js, the fixture) carries. The versions that were actually
 * installed are written to `<work>/prepared.json`, which every later command reads rather than
 * trusting a manifest.
 *
 * `--upwind-tarballs` installs the `upwind` target from tarballs `pack-workspace.ts` made of this
 * checkout instead of from npm. The lockfile then changes for those packages and for nothing else
 * it pins, so the install is not a frozen one, and the report says which commit was packed.
 *
 * `--versions` puts other published versions in place of the pinned ones, wherever an application
 * names those packages itself: to check a release without moving what the last report was made with.
 */
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { COMMON_OPTIONS, commonOptions, parseArgs } from './lib/options.ts';
import { commandFailure, runMeasured, stopOnSignals } from './lib/process.ts';
import { commandEnv, installedVersion, materialise } from './lib/workspace.ts';
import type { FixtureName } from './probes/index.ts';
import type { TargetName } from './targets/types.ts';

const INSTALL_TIMEOUT_MS = 20 * 60_000;

export interface PreparedApp {
  readonly fixture: FixtureName;
  readonly target: TargetName;
  readonly appDir: string;
  readonly install: string;
  readonly versions: Readonly<Record<string, string | undefined>>;
  /** The commit of this repository the target's packages were packed from, when not from npm. */
  readonly source?: PackedSource;
}

export interface PackedSource {
  readonly commit: string;
  readonly dirty: boolean;
}

export interface Prepared {
  readonly preparedAt: string;
  readonly node: string;
  readonly apps: readonly PreparedApp[];
}

export function preparedFile(workDir: string): string {
  return path.join(workDir, 'prepared.json');
}

export async function readPrepared(workDir: string): Promise<Prepared> {
  const file = preparedFile(workDir);
  if (!existsSync(file)) {
    throw new Error(
      `${file} does not exist: run \`node src/prepare.ts --work-dir ${workDir}\` first`,
    );
  }
  return JSON.parse(await readFile(file, 'utf8')) as Prepared;
}

interface Tarballs {
  readonly source: PackedSource;
  /** Package name to the tarball's absolute path. */
  readonly files: Readonly<Record<string, string>>;
}

/** The package a tarball is of: `pnpm pack` names `@stayingupwind/core` `stayingupwind-core-0.7.0.tgz`. */
export function packageOf(tarball: string): string {
  // The first number with two dots after a hyphen begins the version, which may go on to a
  // prerelease with hyphens of its own.
  const name = /^(.+?)-\d+\.\d+\.\d+.*\.tgz$/u.exec(tarball)?.[1];
  if (name === undefined) {
    throw new Error(`${tarball} is not named as \`pnpm pack\` names a tarball`);
  }
  return name.replace(/^stayingupwind-/u, '@stayingupwind/');
}

async function readTarballs(directory: string): Promise<Tarballs> {
  const manifest = JSON.parse(await readFile(path.join(directory, 'workspace.json'), 'utf8')) as {
    commit: string;
    dirty: boolean;
    tarballs: string[];
  };
  const files: Record<string, string> = {};
  for (const tarball of manifest.tarballs) {
    files[packageOf(tarball)] = path.join(directory, tarball);
  }
  return { source: { commit: manifest.commit, dirty: manifest.dirty }, files };
}

/**
 * Points an application at the packed packages: the two it names itself, and through `overrides`
 * the two those depend on, which would otherwise come from the registry.
 */
async function useTarballs(appDir: string, tarballs: Tarballs): Promise<void> {
  const file = path.join(appDir, 'package.json');
  const manifest = JSON.parse(await readFile(file, 'utf8')) as {
    devDependencies?: Record<string, string>;
  };
  manifest.devDependencies ??= {};
  const overrides: string[] = [];
  for (const [name, tarball] of Object.entries(tarballs.files)) {
    const specifier = `file:${tarball}`;
    if (name in manifest.devDependencies) {
      manifest.devDependencies[name] = specifier;
    }
    overrides.push(`  ${JSON.stringify(name)}: ${JSON.stringify(specifier)}\n`);
  }
  await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`);
  await appendFile(path.join(appDir, 'pnpm-workspace.yaml'), `overrides:\n${overrides.join('')}`);
}

/** `name@version` pairs, with an exact version each. */
export function readVersions(value: string): ReadonlyMap<string, string> {
  const versions = new Map<string, string>();
  for (const item of value.split(',').map((part) => part.trim())) {
    const match = /^(@?[^@\s]+)@(\d+\.\d+\.\d+\S*)$/u.exec(item);
    if (match?.[1] === undefined || match[2] === undefined) {
      throw new Error(`--versions takes name@1.2.3 pairs, and not ${JSON.stringify(item)}`);
    }
    versions.set(match[1], match[2]);
  }
  return versions;
}

/** Writes them into the application's manifest, and says whether it names any of them. */
async function useVersions(
  appDir: string,
  versions: ReadonlyMap<string, string>,
): Promise<boolean> {
  const file = path.join(appDir, 'package.json');
  const manifest = JSON.parse(await readFile(file, 'utf8')) as Record<
    'dependencies' | 'devDependencies',
    Record<string, string> | undefined
  >;
  let changed = false;
  for (const dependencies of [manifest.dependencies, manifest.devDependencies]) {
    for (const [name, version] of versions) {
      if (dependencies !== undefined && name in dependencies) {
        dependencies[name] = version;
        changed = true;
      }
    }
  }
  if (changed) {
    await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  return changed;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      ...COMMON_OPTIONS,
      'upwind-tarballs': { type: 'string' },
      versions: { type: 'string' },
    },
  });
  const options = commonOptions(values);
  stopOnSignals();
  const tarballs =
    values['upwind-tarballs'] === undefined
      ? undefined
      : await readTarballs(path.resolve(values['upwind-tarballs']));
  const versionsAsked = values.versions === undefined ? undefined : readVersions(values.versions);
  await mkdir(options.workDir, { recursive: true });
  const logDir = path.join(options.workDir, 'logs');
  await mkdir(logDir, { recursive: true });

  let previous: PreparedApp[] = [];
  if (existsSync(preparedFile(options.workDir))) {
    previous = [...(await readPrepared(options.workDir)).apps];
  }
  const apps = new Map(previous.map((app) => [`${app.fixture}/${app.target}`, app]));
  const save = async (): Promise<void> => {
    const prepared: Prepared = {
      preparedAt: new Date().toISOString(),
      node: process.version,
      apps: [...apps.values()],
    };
    // Moved into place whole: an interrupt while it is written leaves the record from before.
    const file = preparedFile(options.workDir);
    await writeFile(`${file}.tmp`, `${JSON.stringify(prepared, null, 2)}\n`);
    await rename(`${file}.tmp`, file);
  };

  for (const fixture of options.fixtures) {
    for (const target of options.targets) {
      // Not on record from before its directory is replaced until it is installed again: a record of
      // what was there before would be read as one of what is.
      apps.delete(`${fixture}/${target.name}`);
      await save();
      const appDir = await materialise(options.workDir, fixture, target.name);
      const packed = target.name === 'upwind' ? tarballs : undefined;
      if (packed !== undefined) {
        await useTarballs(appDir, packed);
      }
      const moved = versionsAsked !== undefined && (await useVersions(appDir, versionsAsked));
      const lockfile =
        packed === undefined && !moved ? '--frozen-lockfile' : '--no-frozen-lockfile';
      const install = `pnpm install ${lockfile}`;
      process.stdout.write(`${fixture}/${target.name}: ${install} in ${appDir}\n`);
      const result = await runMeasured({
        command: ['pnpm', 'install', lockfile],
        cwd: appDir,
        env: commandEnv(appDir),
        logFile: path.join(logDir, `install-${fixture}-${target.name}.log`),
        timeoutMs: INSTALL_TIMEOUT_MS,
      });
      const failure = commandFailure(result);
      if (failure !== undefined) {
        throw new Error(
          `${install} failed for ${fixture}/${target.name}: ${failure}; see ${logDir}/install-${fixture}-${target.name}.log`,
        );
      }
      const versions: Record<string, string | undefined> = {};
      for (const name of target.packages) {
        versions[name] = await installedVersion(appDir, name);
      }
      apps.set(`${fixture}/${target.name}`, {
        fixture,
        target: target.name,
        appDir,
        install,
        versions,
        ...(packed !== undefined && { source: packed.source }),
      });
      await save();
      process.stdout.write(
        `  ${Object.entries(versions)
          .map(([name, version]) => `${name}@${version ?? 'missing'}`)
          .join(' ')} (${Math.round(result.wallMs / 1000)} s)\n`,
      );
    }
  }
  process.stdout.write(`wrote ${preparedFile(options.workDir)}\n`);
}

if (import.meta.main) {
  await main();
}
