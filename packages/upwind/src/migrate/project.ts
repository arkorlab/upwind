import path from 'node:path';

import { appsBelow } from './apps.ts';
import { exists, isRecord, readText, recordIn } from './files.ts';
import { catalogRange, type Locked, lockedVersion } from './locked.ts';
import { type Manager, managerOf } from './manager.ts';
import { openNextOf } from './open-next.ts';
import { nextFacts, nodeFacts } from './support.ts';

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
  /** Where the project declares no Next.js of its own: the apps below it that do. */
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
  readonly installed: {
    readonly upwind: string | undefined;
    readonly adapter: string | undefined;
    readonly sdk: string | undefined;
  };
  readonly vercel: { readonly config: boolean; readonly crons: number; readonly linked: boolean };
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

const NEXT_CONFIGS = [
  'next.config.ts',
  'next.config.mts',
  'next.config.mjs',
  'next.config.js',
  'next.config.cjs',
];
function stringsOf(value: unknown): Readonly<Record<string, string>> {
  if (!isRecord(value)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** A dependency's range as the manifest declares it, in either list. */
function declared(manifest: Readonly<Record<string, unknown>>, name: string): string | undefined {
  return stringsOf(manifest['dependencies'])[name] ?? stringsOf(manifest['devDependencies'])[name];
}

/** The installed package's version, from the nearest `node_modules` up from the project. */
async function installedVersion(projectDir: string, name: string): Promise<string | undefined> {
  for (let at = projectDir; ;) {
    const text = await readText(path.join(at, 'node_modules', name, MANIFEST));
    if (text !== undefined) {
      const version = recordIn(text)?.['version'];
      return typeof version === 'string' ? version : undefined;
    }
    const up = path.dirname(at);
    if (up === at) {
      return undefined;
    }
    at = up;
  }
}

/** The workspace's root up from the project, relative to it, where one encloses it. */
async function workspaceRootOf(projectDir: string): Promise<string | undefined> {
  for (let at = projectDir; ;) {
    if (await exists(path.join(at, 'pnpm-workspace.yaml'))) {
      return path.relative(projectDir, at) || '.';
    }
    // A manifest that does not parse says nothing of a workspace.
    if (recordIn(await readText(path.join(at, MANIFEST)))?.['workspaces'] !== undefined) {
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
async function vercelOf(projectDir: string): Promise<ProjectFacts['vercel']> {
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
    config: text !== undefined,
    crons,
    linked: await exists(path.join(projectDir, '.vercel')),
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
  },
): Promise<ProjectFacts['next']> {
  const range = manifest === undefined ? undefined : declared(manifest, 'next');
  const installed = await installedVersion(projectDir, 'next');
  const app = typeof manifest?.['name'] === 'string' ? manifest['name'] : undefined;
  const wanted = { name: 'next', app, declared: range ?? '' };
  const root = path.resolve(projectDir, workspace.root ?? '.');
  return nextFacts({
    declared: range,
    installed,
    locked:
      range === undefined || installed !== undefined
        ? undefined
        : await lockedVersion(projectDir, workspace.lockfiles, wanted),
    catalog:
      range === undefined ? undefined : await catalogRange(root, workspace.manager, 'next', range),
  });
}

/** Everything `upwind migrate` reads of the project, read and never run. */
export async function readProject(projectDir: string): Promise<ProjectFacts> {
  const manifest = await manifestOf(projectDir);
  const value = manifest?.value;
  const workspaceRoot = await workspaceRootOf(projectDir);
  const { manager, lockfiles } = await managerOf(projectDir, value, workspaceRoot);
  const next = await nextOf(projectDir, value, {
    root: workspaceRoot,
    manager: manager.name,
    lockfiles,
  });
  const nextConfig = await firstOf(projectDir, NEXT_CONFIGS);
  return {
    packageJson: manifest === undefined ? undefined : { file: MANIFEST, ...manifest },
    manager,
    workspaceRoot,
    workspaceApps: next.declared === undefined ? await appsBelow(projectDir) : [],
    node: nodeFacts(await nodeAsked(projectDir, value)),
    next,
    scripts: stringsOf(value?.['scripts']),
    installed: {
      upwind: value === undefined ? undefined : declared(value, 'upwind'),
      adapter: value === undefined ? undefined : declared(value, '@stayingupwind/adapter'),
      sdk: value === undefined ? undefined : declared(value, '@stayingupwind/sdk'),
    },
    vercel: await vercelOf(projectDir),
    openNext: await openNextOf(projectDir, {
      dependency: value !== undefined && declared(value, '@opennextjs/cloudflare') !== undefined,
      nextConfig: nextConfig?.text,
    }),
    nextConfig,
    gitignore: await readIf(projectDir, '.gitignore'),
  };
}
