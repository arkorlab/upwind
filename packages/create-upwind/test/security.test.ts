import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type {
  hasCurrentAgentRules,
  hasCurrentAgentUpgrade,
} from 'next/dist/server/lib/generate-agent-files.js';
import { afterEach, describe, expect, it } from 'vitest';

import { refreshAgentRules, writeAgentRules } from '../src/agents.ts';
import { directoryCommand } from '../src/create.ts';

/** A package named `next` at `root`, whose `generate-agent-files.js` is `source`. */
async function nextModule(root: string, source: string): Promise<void> {
  const helperDir = path.join(root, 'dist/server/lib');
  await mkdir(helperDir, { recursive: true });
  await writeFile(
    path.join(root, 'package.json'),
    JSON.stringify({ name: 'next', type: 'commonjs' }),
  );
  await writeFile(path.join(helperDir, 'generate-agent-files.js'), source);
}

async function nextPackage(root: string, marker: string): Promise<void> {
  await nextModule(
    root,
    `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'imported'); exports.writeAgentFiles = () => {};`,
  );
}

/**
 * A stand-in `generate-agent-files.js` with the named writers, each of which notes its name in the
 * project's `calls` file before running its body.
 *
 * `named` assigns to `exports`, which Node's lexer reads out of a CommonJS module; `default` assigns
 * through an alias it cannot follow, so an importer gets the whole of `module.exports` under
 * `default` — the two shapes `refreshAgentRules` reads.
 */
function writers(shape: 'default' | 'named', bodies: Readonly<Record<string, string>>): string {
  const object = shape === 'named' ? 'exports' : 'exported';
  return [
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    'const exported = module.exports;',
    ...Object.entries(bodies).map(
      ([name, body]) =>
        String.raw`${object}.${name} = (dir) => { fs.appendFileSync(path.join(dir, 'calls'), '${name}\n'); ${body} };`,
    ),
  ].join('\n');
}

/** The writers a stand-in was called with, in order. */
async function calls(target: string): Promise<string[]> {
  return (await readFile(path.join(target, 'calls'), 'utf8')).trimEnd().split('\n');
}

async function installMapping(target: string, marker: string, linked: boolean): Promise<void> {
  await mkdir(path.join(target, 'node_modules'), { recursive: true });
  const mapping = path.join(target, 'node_modules/next');
  if (linked) {
    const installed = path.join(target, '../store/next');
    await nextPackage(installed, marker);
    await symlink(installed, mapping, 'dir');
  } else await nextPackage(mapping, marker);
}

describe('scaffolder security', () => {
  const directories: string[] = [];
  async function directory(): Promise<string> {
    const dir = await mkdtemp(path.join(tmpdir(), 'upwind-scaffold-security-'));
    directories.push(dir);
    return dir;
  }

  /** A project whose own Next.js mapping holds a stand-in `generate-agent-files.js`. */
  async function project(source: string): Promise<string> {
    const target = path.join(await directory(), 'app');
    await nextModule(path.join(target, 'node_modules/next'), source);
    return target;
  }

  afterEach(async () => {
    await Promise.all(
      directories.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  describe('scaffold agent helper provenance', () => {
    it.each([false, true])(
      'loads the explicit dependency mapping (symlink: %s)',
      async (linked) => {
        const base = await directory();
        const target = path.join(base, 'app');
        const marker = path.join(base, 'marker');
        await installMapping(target, marker, linked);

        await expect(refreshAgentRules(target)).resolves.toBe(true);
        await expect(readFile(marker, 'utf8')).resolves.toBe('imported');
      },
    );

    it('keeps static rules without importing a planted ancestor package', async () => {
      const base = await directory();
      const target = path.join(base, 'app');
      const marker = path.join(base, 'marker');
      await mkdir(target);
      await writeAgentRules(target);
      await writeFile(path.join(target, '.pnp.cjs'), 'module.exports = {};');
      await nextPackage(path.join(base, 'node_modules/next'), marker);
      const original = await readFile(path.join(target, 'AGENTS.md'), 'utf8');

      await expect(refreshAgentRules(target)).resolves.toBe(false);
      await expect(readFile(path.join(target, 'AGENTS.md'), 'utf8')).resolves.toBe(original);
      await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' });
    });

    it('does not import a helper symlink that escapes the selected Next package', async () => {
      const base = await directory();
      const target = path.join(base, 'app');
      const marker = path.join(base, 'marker');
      const mapping = path.join(target, 'node_modules/next');
      await nextPackage(mapping, marker);
      const helper = path.join(mapping, 'dist/server/lib/generate-agent-files.js');
      const outside = path.join(base, 'outside.cjs');
      await writeFile(outside, await readFile(helper));
      await rm(helper);
      await symlink(outside, helper);

      await expect(refreshAgentRules(target)).resolves.toBe(false);
      await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' });
    });
  });

  describe('blocks written by the installed Next.js', () => {
    const RULES = "fs.writeFileSync(path.join(dir, 'AGENTS.md'), 'rules\\n');";

    it.each(['named', 'default'] as const)(
      'writes the upgrade block after the rules block (exports: %s)',
      async (shape) => {
        const target = await project(
          writers(shape, { writeAgentFiles: RULES, writeAgentUpgradeFiles: '' }),
        );

        await expect(refreshAgentRules(target)).resolves.toBe(true);
        await expect(calls(target)).resolves.toStrictEqual([
          'writeAgentFiles',
          'writeAgentUpgradeFiles',
        ]);
      },
    );

    it('writes the rules block alone for a Next.js with no upgrade writer (16.4)', async () => {
      const target = await project(writers('named', { writeAgentFiles: RULES }));

      await expect(refreshAgentRules(target)).resolves.toBe(true);
      await expect(calls(target)).resolves.toStrictEqual(['writeAgentFiles']);
      await expect(readFile(path.join(target, 'AGENTS.md'), 'utf8')).resolves.toBe('rules\n');
    });

    it.each([
      ['throws', "throw new Error('read-only');"],
      ['rejects', "return Promise.reject(new Error('read-only'));"],
    ])('keeps the rules block when the upgrade writer %s', async (_, body) => {
      const target = await project(
        writers('named', { writeAgentFiles: RULES, writeAgentUpgradeFiles: body }),
      );

      await expect(refreshAgentRules(target)).resolves.toBe(true);
      await expect(calls(target)).resolves.toStrictEqual([
        'writeAgentFiles',
        'writeAgentUpgradeFiles',
      ]);
      await expect(readFile(path.join(target, 'AGENTS.md'), 'utf8')).resolves.toBe('rules\n');
    });

    // The real thing: the workspace's own Next.js (the catalog pin, 16.5 on), mapped into a project
    // the way an install maps it. `next dev`'s sync writes a block only when its `hasCurrent…` says
    // the file lacks it, so both saying it is there is a first run that changes nothing.
    it("leaves nothing for the installed Next.js's first `next dev` to write", async () => {
      const require = createRequire(import.meta.url);
      const next = require('next/dist/server/lib/generate-agent-files.js') as {
        hasCurrentAgentRules: typeof hasCurrentAgentRules;
        hasCurrentAgentUpgrade: typeof hasCurrentAgentUpgrade;
      };
      const target = path.join(await directory(), 'app');
      await mkdir(path.join(target, 'node_modules'), { recursive: true });
      await symlink(
        path.dirname(require.resolve('next/package.json')),
        path.join(target, 'node_modules/next'),
        'dir',
      );
      await writeAgentRules(target);

      await expect(refreshAgentRules(target)).resolves.toBe(true);
      expect(next.hasCurrentAgentRules(target)).toBe(true);
      expect(next.hasCurrentAgentUpgrade(target)).toBe(true);
    });
  });

  describe('displayed directory command', () => {
    it('quotes PowerShell expansion, wildcards, drives, and every single-quote delimiter literally', () => {
      const value = String.raw`D:\$(Write-Output owned)\a[b] %HOME% '‘’‚‛`;

      expect(directoryCommand(value, 'win32')).toBe(
        String.raw`Set-Location -LiteralPath 'D:\$(Write-Output owned)\a[b] %HOME% ''‘‘’’‚‚‛‛'`,
      );
      expect(directoryCommand('-folder', 'win32')).toBe("Set-Location -LiteralPath '-folder'");
    });

    it('retains POSIX quoting and protects leading dashes', () => {
      expect(directoryCommand('-folder', 'linux')).toBe('cd ./-folder');
      expect(directoryCommand("a'b $(echo x)", 'linux')).toBe(String.raw`cd 'a'\''b $(echo x)'`);
    });
  });
});
