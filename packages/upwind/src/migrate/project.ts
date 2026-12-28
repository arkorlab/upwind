import path from 'node:path';

import { UPWIND_CONFIG_FILES } from '../config-files.ts';
import { CRON_SECRET } from '../deploy/workers/protocol.ts';
import { appsBelow, declaredAbove, holdsApp, isWorkspaceRoot, NEXT_CONFIGS } from './apps.ts';
import {
  directoryIssue,
  exists,
  installedVersion,
  isRecord,
  readText,
  recordIn,
  stringsOf,
} from './files.ts';
import { catalogRange, type Locked, lockedVersion } from './locked.ts';
import { type Manager, managerOf } from './manager.ts';
import { openNextOf } from './open-next.ts';
import { simpleBuild } from './scripts.ts';
import { sourceFilesWith } from './source-files.ts';
import { nextFacts, nodeFacts } from './support.ts';
import { namesSecret } from './upwind-config.ts';

/**
 * What `upwind migrate` reads of a project before it says anything: its manifest and scripts, the
 * package manager it is installed with, whether it is an app inside a workspace or the workspace's
 * root, the Node.js and Next.js it asks for, and what it brings from Vercel or OpenNext.
 *
 * Everything here is read from files. Nothing of the project runs — not its `next.config`, not a
 * script — and nothing is installed, fetched or written.
 */

/** A file of the project, as it was read: what an edit starts from and is checked against. */
export interface ReadFile {
  readonly file: string;
  readonly text: string;
}

/** What a version found comes to against the range upwind supports. */
export type Support = 'supported' | 'unsupported' | 'unknown';

export interface ProjectFacts {
  readonly packageJson:
    | (ReadFile & { readonly value: Readonly<Record<string, unknown>> })
    | undefined;
  readonly manager: {
    readonly name: Manager;
    readonly from: string;
    /** The lockfiles of any other manager beside it, which an install with this one leaves behind. */
    readonly otherLockfiles: readonly string[];
  };
  /** The workspace the project is in, by its root relative to the project; none where it is in none. */
  readonly workspaceRoot: string | undefined;
  /** Whether the directory is an app itself. */
  readonly isApp: boolean;
  /** Where it is none: the apps below it. */
  readonly workspaceApps: readonly string[];
  readonly node: {
    readonly running: string;
    /** What the project pins or asks for: `engines.node`, `.nvmrc`, `.node-version`. */
    readonly asked: readonly { readonly where: string; readonly range: string }[];
    readonly support: Support;
    readonly note: string;
  };
  readonly next: {
    readonly declared: string | undefined;
    readonly installed: string | undefined;
    /** The version its lockfile holds, and which file that is, where none is installed. */
    readonly locked: Locked | undefined;
    /** The range its catalog gives it, where it is declared as `catalog:`. */
    readonly catalog: string | undefined;
    readonly support: Support;
    readonly note: string;
  };
  readonly scripts: Readonly<Record<string, string>>;
  /** Where the build script looks for routes and config, relative to the package. */
  readonly buildDirectory: string;
  readonly buildDirectoryIssue: string | undefined;
  readonly catalogs: Readonly<Record<string, string | undefined>>;
  readonly installed: {
    readonly upwind: string | undefined;
    readonly adapter: string | undefined;
    readonly sdk: string | undefined;
  };
  readonly vercel: {
    readonly config: boolean;
    readonly crons: number;
    /** Where there are cron jobs: the files that read `CRON_SECRET`, relative to the project. */
    readonly cronSecretIn: readonly string[];
    readonly linked: boolean;
  };
  /** Upwind's own configuration file, where the project has one already. */
  readonly upwindConfig:
    | {
        readonly file: string;
        /** Whether it gives a deployment `CRON_SECRET`, by `deploy.secrets`. */
        readonly namesCronSecret: boolean;
      }
    | undefined;
  readonly openNext: {
    readonly dependency: boolean;
    readonly config: string | undefined;
    /** Files that call `getCloudflareContext`, relative to the project. */
    readonly contextCalls: readonly string[];
    /** Whether `next.config` calls `initOpenNextCloudflareForDev`. */
    readonly devInit: boolean;
  };
  readonly nextConfig: ReadFile | undefined;
  readonly gitignore: ReadFile | undefined;
}

const MANIFEST = 'package.json';

/** A dependency's range as the manifest declares it, in either list. */
function declared(manifest: Readonly<Record<string, unknown>>, name: string): string | undefined {
  return stringsOf(manifest['dependencies'])[name] ?? stringsOf(manifest['devDependencies'])[name];
}

/** The workspace's root up from the project, relative to it, where one encloses it. */
async function workspaceRootOf(projectDir: string): Promise<string | undefined> {
  for (let at = projectDir; ;) {
    // A manifest that does not parse says nothing of a workspace.
    const manifest = recordIn(await readText(path.join(at, MANIFEST)));
    if (await isWorkspaceRoot(at, manifest)) {
      return path.relative(projectDir, at) || '.';
    }
    const up = path.dirname(at);
    if (up === at) {
      return undefined;
    }
    at = up;
  }
}

async function readIf(projectDir: string, file: string): Promise<ReadFile | undefined> {
  const text = await readText(path.join(projectDir, file));
  return text === undefined ? undefined : { file, text };
}

/** The manifest, parsed; nothing where there is none or it does not parse. */
export async function manifestOf(
  projectDir: string,
): Promise<
  { readonly text: string; readonly value: Readonly<Record<string, unknown>> } | undefined
> {
  const text = await readText(path.join(projectDir, MANIFEST));
  const value = recordIn(text);
  return text === undefined || value === undefined ? undefined : { text, value };
}

/** Where the project says which Node.js it runs on. */
async function nodeAsked(
  projectDir: string,
  manifest: Readonly<Record<string, unknown>> | undefined,
): Promise<{ where: string; range: string }[]> {
  const asked: { where: string; range: string }[] = [];
  const engines = isRecord(manifest?.['engines']) ? manifest['engines'] : {};
  if (typeof engines['node'] === 'string') {
    asked.push({ where: 'engines.node', range: engines['node'] });
  }
  for (const file of ['.nvmrc', '.node-version']) {
    // Its first line, as nvm reads it: what is after it says nothing of the version.
    const pinned = (await readText(path.join(projectDir, file)))?.split('\n', 1)[0]?.trim();
    if (pinned !== undefined && pinned !== '') {
      asked.push({ where: file, range: pinned });
    }
  }
  return asked;
}

/** What the project brings from Vercel: its file, its cron jobs, a linked project. */
async function vercelOf(projectDir: string, at: string): Promise<ProjectFacts['vercel']> {
  const text = await readText(path.join(projectDir, 'vercel.json'));
  let crons = 0;
  if (text !== undefined) {
    try {
      const value: unknown = JSON.parse(text);
      crons = isRecord(value) && Array.isArray(value['crons']) ? value['crons'].length : 0;
    } catch {
      // A vercel.json that does not parse holds no cron job this can count.
    }
  }
  return {
    config:
      text !== undefined || (at !== projectDir && (await exists(path.join(at, 'vercel.json')))),
    crons,
    cronSecretIn: crons > 0 ? await sourceFilesWith(projectDir, CRON_SECRET) : [],
    linked:
      (await exists(path.join(projectDir, '.vercel'))) ||
      (at !== projectDir && (await exists(path.join(at, '.vercel')))),
  };
}

/** The first of the files that is there, read. */
async function firstOf(
  projectDir: string,
  files: readonly string[],
): Promise<ReadFile | undefined> {
  for (const file of files) {
    const read = await readIf(projectDir, file);
    if (read !== undefined) {
      return read;
    }
  }
  return undefined;
}

/** The Next.js the project asks for, and the version it has or would have. */
async function nextOf(
  projectDir: string,
  manifest: Readonly<Record<string, unknown>> | undefined,
  workspace: {
    readonly root: string | undefined;
    readonly manager: Manager;
    readonly lockfiles: readonly string[];
    readonly isApp: boolean;
  },
): Promise<ProjectFacts['next']> {
  const installed = await installedVersion(projectDir, 'next');
  const own = manifest === undefined ? undefined : declared(manifest, 'next');
  // One the app has from its workspace's root is that package's in a lockfile, too.
  const above =
    own === undefined && installed === undefined && workspace.isApp
      ? await declaredAbove(projectDir, 'next')
      : undefined;
  const range = own ?? above?.range;
  const holder = above?.root ?? projectDir;
  const lockfiles = workspace.lockfiles.map((file) =>
    path.relative(holder, path.resolve(projectDir, file)),
  );
  const app = typeof manifest?.['name'] === 'string' ? manifest['name'] : undefined;
  const wanted = { name: 'next', app, declared: range ?? '' };
  const root = path.resolve(projectDir, workspace.root ?? '.');
  return nextFacts({
    declared: range,
    installed,
    locked:
      range === undefined || installed !== undefined
        ? undefined
        : await lockedVersion(holder, lockfiles, wanted),
    catalog:
      range === undefined ? undefined : await catalogRange(root, workspace.manager, 'next', range),
  });
}

/** Resolve only directories named literally by the script, within this package or its workspace. */
async function siteOf(
  root: string,
  projectDir: string,
  scripts: ProjectFacts['scripts'],
): Promise<{
  readonly directory: string;
  readonly site: string;
  readonly issue: string | undefined;
}> {
  const build = simpleBuild(scripts['build'] ?? '');
  const named = build?.directory ?? '.';
  if (build?.issue !== undefined) {
    return { directory: named, site: projectDir, issue: build.issue };
  }
  const directory = path.posix.normalize(named).replace(/\/$/u, '') || '.';
  const site = path.resolve(projectDir, directory);
  const relative = path.relative(root, site).split(path.sep).join('/');
  const issue = await directoryIssue(root, relative);

  return { directory, site, issue };
}

/** Everything `upwind migrate` reads of the project, read and never run. */
export async function readProject(projectDir: string): Promise<ProjectFacts> {
  const manifest = await manifestOf(projectDir);
  const value = manifest?.value;
  const workspaceRoot = await workspaceRootOf(projectDir);
  const { manager, lockfiles } = await managerOf(projectDir, value, workspaceRoot);
  const here = await holdsApp(projectDir);
  const next = await nextOf(projectDir, value, {
    root: workspaceRoot,
    manager: manager.name,
    lockfiles,
    isApp: here,
  });
  const scripts = stringsOf(value?.['scripts']);
  const root = path.resolve(projectDir, workspaceRoot ?? '.');
  const { directory, site, issue } = await siteOf(root, projectDir, scripts);
  // Commands always run from the package. Record file names from there too, for the report and
  // for the edit that needs to replace the same file it read.
  const siteFile = (file: string): string => path.posix.join(directory, file);
  const nextConfig =
    issue === undefined
      ? await firstOf(
          projectDir,
          NEXT_CONFIGS.map((file) => siteFile(file)),
        )
      : undefined;
  const upwindConfig =
    issue === undefined
      ? await firstOf(
          projectDir,
          UPWIND_CONFIG_FILES.map((file) => siteFile(file)),
        )
      : undefined;
  const vercel = await vercelOf(issue === undefined ? site : projectDir, projectDir);
  const openNext = await openNextOf(issue === undefined ? site : projectDir, {
    dependency: value !== undefined && declared(value, '@opennextjs/cloudflare') !== undefined,
    nextConfig: nextConfig?.text,
  });
  const catalog = async (name: string): Promise<string | undefined> => {
    return await catalogRange(
      root,
      manager.name,
      name,
      value === undefined ? '' : (declared(value, name) ?? ''),
    );
  };
  const workspaceApps = here ? [] : await appsBelow(projectDir);
  return {
    packageJson: manifest === undefined ? undefined : { file: MANIFEST, ...manifest },
    manager,
    workspaceRoot,
    // A workspace's root that declares Next.js for no app below it has nothing else to be.
    isApp: here || (next.declared !== undefined && workspaceApps.length === 0),
    workspaceApps,
    node: nodeFacts(await nodeAsked(projectDir, value)),
    next,
    scripts,
    buildDirectory: directory,
    buildDirectoryIssue: issue,
    catalogs: {
      upwind: await catalog('upwind'),
      '@stayingupwind/adapter': await catalog('@stayingupwind/adapter'),
    },
    installed: {
      upwind: value === undefined ? undefined : declared(value, 'upwind'),
      adapter: value === undefined ? undefined : declared(value, '@stayingupwind/adapter'),
      sdk: value === undefined ? undefined : declared(value, '@stayingupwind/sdk'),
    },
    vercel: { ...vercel, cronSecretIn: vercel.cronSecretIn.map((file) => siteFile(file)) },
    // Not its text, which is the project's own and would be in the JSON report.
    upwindConfig: upwindConfig && {
      file: upwindConfig.file,
      namesCronSecret: namesSecret(upwindConfig.file, upwindConfig.text, CRON_SECRET),
    },
    openNext: {
      ...openNext,
      config: openNext.config === undefined ? undefined : siteFile(openNext.config),
      contextCalls: openNext.contextCalls.map((file) => siteFile(file)),
    },
    nextConfig,
    gitignore: await readIf(projectDir, '.gitignore'),
  };
}
