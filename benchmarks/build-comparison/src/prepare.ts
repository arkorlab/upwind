/**
 * Writes each application under test and installs its dependencies.
 *
 *   node src/prepare.ts [--work-dir <dir>] [--fixtures core,cache-components] [--targets next,upwind,opennext,vinext]
 *
 * For every fixture and target: an empty `<work>/<fixture>/<target>`, the fixture copied into it,
 * the target's overlay copied over that, and `npm ci` against the lockfile the overlay (or, for
 * plain Next.js, the fixture) carries. The versions that were actually installed are written to
 * `<work>/prepared.json`, which every later command reads rather than trusting a manifest.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { COMMON_OPTIONS, commonOptions, parseArgs } from './lib/options.ts';
import { commandFailure, runMeasured } from './lib/process.ts';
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

async function main(): Promise<void> {
  const { values } = parseArgs({ options: COMMON_OPTIONS });
  const options = commonOptions(values);
  await mkdir(options.workDir, { recursive: true });
  const logDir = path.join(options.workDir, 'logs');
  await mkdir(logDir, { recursive: true });

  let previous: PreparedApp[] = [];
  if (existsSync(preparedFile(options.workDir))) {
    previous = [...(await readPrepared(options.workDir)).apps];
  }
  const apps = new Map(previous.map((app) => [`${app.fixture}/${app.target}`, app]));

  for (const fixture of options.fixtures) {
    for (const target of options.targets) {
      const appDir = await materialise(options.workDir, fixture, target.name);
      const locked = existsSync(path.join(appDir, 'package-lock.json'));
      const install = locked ? 'npm ci' : 'npm install';
      process.stdout.write(`${fixture}/${target.name}: ${install} in ${appDir}\n`);
      const result = await runMeasured({
        command: ['npm', locked ? 'ci' : 'install', '--no-audit', '--no-fund'],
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
      });
      process.stdout.write(
        `  ${Object.entries(versions)
          .map(([name, version]) => `${name}@${version ?? 'missing'}`)
          .join(' ')} (${Math.round(result.wallMs / 1000)} s)\n`,
      );
    }
  }
  const prepared: Prepared = {
    preparedAt: new Date().toISOString(),
    node: process.version,
    apps: [...apps.values()],
  };
  await writeFile(preparedFile(options.workDir), `${JSON.stringify(prepared, null, 2)}\n`);
  process.stdout.write(`wrote ${preparedFile(options.workDir)}\n`);
}

if (import.meta.main) {
  await main();
}
