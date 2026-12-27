import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { PNPM_SETTINGS } from '../src/pnpm.ts';

/**
 * That the `allowBuilds` an application gets from create-upwind answers every dependency of it that
 * has a build script — the answer pnpm 11 and later refuse to install without
 * (`ERR_PNPM_IGNORED_BUILDS`), which is what `pnpm create upwind` failed on in 0.6.0.
 *
 * pnpm's lockfile does not say which packages have a build script. This repository's own
 * `pnpm-workspace.yaml` does, in effect: its install, under the same refusal, has to answer every
 * one of them, and `upwind` and the adapter are among what it installs. So each package in their
 * closure that the repository answers is one an application installs too, and has to be answered
 * the same way there. The site, an application create-upwind made, has to answer each of them the
 * same way as well; it may answer more, for dependencies only it installs.
 */

const REPO = path.join(import.meta.dirname, '../../..');
/** What an application made by create-upwind depends on, from this repository. */
const APPLICATION_PACKAGES = ['packages/upwind', 'packages/adapter'];

/** A `pnpm-workspace.yaml`'s `allowBuilds`: each package's name, and whether its script runs. */
function allowBuildsOf(yaml: string): Map<string, boolean> {
  const lines = yaml.split('\n');
  const verdicts = new Map<string, boolean>();
  const after = lines.slice(lines.indexOf('allowBuilds:') + 1);
  for (const line of after) {
    if (/^\S/u.test(line)) {
      break;
    }
    const entry = /^ {2}'?([^':\s]+)'?:\s*(true|false)\s*$/u.exec(line);
    if (entry?.[1] !== undefined) {
      verdicts.set(entry[1], entry[2] === 'true');
    }
  }
  return verdicts;
}

const unquoted = (text: string): string => text.replaceAll("'", '');

/** A dependency as a lockfile names it, `name@version`, its peers' suffix and all. */
function keyOf(name: string, version: string): string {
  return `${unquoted(name)}@${unquoted(version)}`;
}

/** A package's name, from its lockfile key: `@scope/name@1.0.0(peer@2)` is `@scope/name`. */
function nameOf(key: string): string {
  return key.slice(0, key.indexOf('@', 1));
}

interface Lockfile {
  /** Each importer's production dependencies, as `name@version` or `link:<path>`. */
  readonly importers: Map<string, string[]>;
  /** Each package's own dependencies, optional ones among them. */
  readonly snapshots: Map<string, string[]>;
}

/** An importer or a package, at the head of its entry. */
const HEAD = /^ {2}(\S.*):$/u;
/** One of its sections: `dependencies:`, `devDependencies:`, `optionalDependencies:`... */
const SECTION = /^ {4}(\w+):$/u;
/** A package's dependency, in a line: `name: version`. */
const INLINE = /^ {6}(\S+): (\S+)$/u;
/** An importer's dependency: its name, then its specifier and version under it. */
const NAMED = /^ {6}(\S+):$/u;
const VERSION = /^ {8}version: (\S+)$/u;
/** The sections an application installs: not a package's development dependencies. */
const PRODUCTION: ReadonlySet<string> = new Set(['dependencies', 'optionalDependencies']);

interface Reading {
  current: string[] | undefined;
  collecting: boolean;
  pending: string | undefined;
}

function readDependency(line: string, into: string[], reading: Reading): void {
  const inline = INLINE.exec(line);
  if (inline?.[1] !== undefined && inline[2] !== undefined) {
    into.push(keyOf(inline[1], inline[2]));
    return;
  }
  const named = NAMED.exec(line)?.[1];
  if (named !== undefined) {
    reading.pending = named;
    return;
  }
  const version = VERSION.exec(line)?.[1];
  if (version !== undefined && reading.pending !== undefined) {
    into.push(version.startsWith('link:') ? version : keyOf(reading.pending, version));
    reading.pending = undefined;
  }
}

/** Each entry of a section of the lockfile, and its production dependencies. */
function entriesOf(lines: readonly string[]): Map<string, string[]> {
  const entries = new Map<string, string[]>();
  const reading: Reading = { current: undefined, collecting: false, pending: undefined };
  for (const line of lines) {
    const entry = HEAD.exec(line)?.[1];
    const kind = SECTION.exec(line)?.[1];
    if (entry !== undefined) {
      reading.current = [];
      reading.collecting = false;
      entries.set(unquoted(entry), reading.current);
    } else if (kind !== undefined) {
      reading.collecting = PRODUCTION.has(kind);
    } else if (reading.collecting && reading.current !== undefined) {
      readDependency(line, reading.current, reading);
    }
  }
  return entries;
}

/**
 * The lockfile's document of the workspace's own packages. pnpm 11 and later write another before
 * it, of the pnpm the repository installs with, which has importers and snapshots of its own.
 */
function readLockfile(file: string, importer: string): Lockfile {
  const documents = readFileSync(file, 'utf8').split(/^---$/mu);
  const lines = (documents.find((document) => document.includes(`\n  ${importer}:\n`)) ?? '').split(
    '\n',
  );
  const importers = lines.indexOf('importers:');
  const packages = lines.indexOf('packages:');
  const snapshots = lines.indexOf('snapshots:');
  return {
    importers: entriesOf(lines.slice(importers + 1, packages)),
    snapshots: entriesOf(lines.slice(snapshots + 1)),
  };
}

/** Every package name these importers' production dependencies reach, through workspace links. */
function closureOf(lockfile: Lockfile, roots: readonly string[]): Set<string> {
  const names = new Set<string>();
  const seen = new Set<string>();
  const queue = roots.map((root) => `importer:${root}`);
  for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
    if (seen.has(item)) {
      continue;
    }
    seen.add(item);
    if (item.startsWith('importer:')) {
      const importer = item.slice('importer:'.length);
      const dependencies = lockfile.importers.get(importer) ?? [];
      queue.push(
        ...dependencies.map((dependency) => {
          return dependency.startsWith('link:')
            ? `importer:${path.posix.join(importer, dependency.slice('link:'.length))}`
            : dependency;
        }),
      );
      continue;
    }
    names.add(nameOf(item));
    queue.push(...(lockfile.snapshots.get(item) ?? []));
  }
  return names;
}

describe('the build scripts an application answers', () => {
  const created = allowBuildsOf(PNPM_SETTINGS);
  const repository = allowBuildsOf(readFileSync(path.join(REPO, 'pnpm-workspace.yaml'), 'utf8'));
  const lockfile = readLockfile(path.join(REPO, 'pnpm-lock.yaml'), 'packages/upwind');
  const reached = closureOf(lockfile, APPLICATION_PACKAGES);

  it('include every one upwind and the adapter bring, answered as this repository answers it', () => {
    const brought = [...repository].filter(([name]) => reached.has(name));

    // The walk reached what an application installs: Wrangler, and the Miniflare under it.
    expect([...reached].filter((name) => ['miniflare', 'wrangler'].includes(name))).toHaveLength(2);
    expect(brought.length).toBeGreaterThan(0);

    for (const [name, verdict] of brought) {
      expect({ name, verdict: created.get(name) }).toStrictEqual({ name, verdict });
    }
  });

  it('are answered the same way by the site, an application create-upwind made, which installs with them', () => {
    const site = allowBuildsOf(
      readFileSync(path.join(REPO, 'web-site', 'pnpm-workspace.yaml'), 'utf8'),
    );

    expect(new Map([...site].filter(([name]) => created.has(name)))).toStrictEqual(created);
    // What the site answers beyond them is for its own dependencies — `core-js`, which `posthog-js`
    // brings — and never for one that comes with upwind or the adapter.
    expect(
      [...site.keys()].filter((name) => !created.has(name) && reached.has(name)),
    ).toStrictEqual([]);
  });

  it('never let every dependency run its scripts, and leave the rest to pnpm to refuse', () => {
    expect(PNPM_SETTINGS).not.toMatch(
      /dangerouslyAllowAllBuilds|onlyBuiltDependencies|neverBuilt/u,
    );
    expect([...created.keys()].toSorted((a, b) => a.localeCompare(b))).toStrictEqual([
      'esbuild',
      'workerd',
    ]);
  });
});

describe('a pnpm install that stops at build scripts', () => {
  it.runIf(process.platform !== 'win32')(
    'is answered with the entries to add, one by one, and never with allowing every script',
    () => {
      const root = mkdtempSync(path.join(os.tmpdir(), 'create-upwind-builds-'));
      try {
        const bin = path.join(root, 'bin');
        mkdirSync(bin);
        // pnpm 11's refusal, as it ends an install.
        writeFileSync(
          path.join(bin, 'pnpm'),
          '#!/bin/sh\necho "[ERR_PNPM_IGNORED_BUILDS] Ignored build scripts: left-pad@1.3.0" >&2\nexit 1\n',
        );
        chmodSync(path.join(bin, 'pnpm'), 0o755);
        const run = spawnSync(
          process.execPath,
          [path.join(import.meta.dirname, '../src/cli.ts'), 'app', '--use-pnpm', '--no-git'],
          {
            cwd: root,
            encoding: 'utf8',
            env: {
              ...process.env,
              PATH: `${bin}${path.delimiter}${process.env['PATH'] ?? ''}`,
              UPWIND_TELEMETRY_DISABLED: '1',
            },
          },
        );

        expect(run.status).toBe(1);
        expect(run.stderr).toContain(
          'If pnpm stopped at ERR_PNPM_IGNORED_BUILDS, answer each package it names under `allowBuilds` in pnpm-workspace.yaml: true to run its build script, false to skip it.',
        );
        expect(run.stderr).not.toMatch(/dangerously|allow all/iu);
        expect(readFileSync(path.join(root, 'app', 'pnpm-workspace.yaml'), 'utf8')).toBe(
          PNPM_SETTINGS,
        );
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
    60_000,
  );
});
