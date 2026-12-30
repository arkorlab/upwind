import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { CloudflareApiError } from '../src/deploy/cloudflare/client.ts';
import {
  describeDiagnostics,
  diagnosticsOf,
  errorIdentifier,
  recordStage,
  resetStage,
} from '../src/diagnostics.ts';
import { ownVersion } from '../src/manifest.ts';
import { bundleOf, deployableFunction, projectDir, writeBundle } from './deploy/bundle.ts';
import { projectWith } from './deploy/project.ts';

/**
 * `--json`, and the summary a failed run prints: one JSON object on stdout whatever the run came to,
 * everything else on stderr, and a summary with nothing in it that is the person's own.
 */

const CLI = path.join(import.meta.dirname, '../src/cli.ts');
/** Empty, as each project's directory starts: left like those, for the system's temporary files. */
const HOME = mkdtempSync(path.join(tmpdir(), 'upwind-output-home-'));

/**
 * What the CLI prints when run in `dir`, with no Cloudflare credential in its environment but those
 * given and no login of `cf` or Wrangler to find: a home of its own, which neither CLI has written to.
 */
function run(
  args: readonly string[],
  credentials: Readonly<Record<string, string>> = {},
): { status: number | null; stdout: string; stderr: string } {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    UPWIND_TELEMETRY_DISABLED: '1',
    HOME,
    USERPROFILE: HOME,
    XDG_CONFIG_HOME: path.join(HOME, '.config'),
    APPDATA: path.join(HOME, 'AppData', 'Roaming'),
  };
  for (const name of Object.keys(env)) {
    if (name.startsWith('CLOUDFLARE_') || name.startsWith('CF_')) {
      Reflect.deleteProperty(env, name);
    }
  }
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...env, ...credentials },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** A project with a build `upwind deploy --build-only` left, and the adapter to read its settings. */
async function builtProject(): Promise<string> {
  const dir = projectDir();
  projectWith({ dir, adapterVersion: await ownVersion(), packageName: 'shop' });
  const bundle = bundleOf(deployableFunction(dir));
  writeBundle(dir, bundle);
  writeFileSync(
    path.join(dir, '.arkor/upwind-deploy.json'),
    JSON.stringify({ v: 1, deploymentId: bundle.deploymentId, upwind: 'test', builtAt: 'now' }),
  );
  return dir;
}

describe('what a command will do before it gets to work', () => {
  it('explains why a saved preference to share data does not override the environment', () => {
    const result = run(['telemetry', 'enable'], {
      DO_NOT_TRACK: '1',
      UPWIND_TELEMETRY_CONFIG_DIR: projectDir(),
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Saved your preference');
    expect(result.stdout).toContain('Telemetry is off because DO_NOT_TRACK is set.');
    expect(result.stdout).not.toContain('Telemetry is on');
  });

  it('tells a dry run with a prebuilt app apart from building or going live', async () => {
    const result = run(['deploy', await builtProject(), '--dry-run', '--prebuilt']);

    expect(result.status).toBe(0);
    expect(result.stderr).toContain("We'll use your existing build to show what would change.");
    expect(result.stderr).toContain('Nothing there will change.');
    expect(result.stderr).not.toContain('live site');
  });

  it.each([
    ['preview', 'URL for your last build'],
    ['preview --check', 'check it, then exit'],
    ['inspect /', 'your local build'],
    ['start', 'the server in .arkor/node/'],
    ['build', 'Nothing gets deployed'],
    ['build --target node', 'package a Node.js server'],
  ])('explains %s even when the project is missing a prerequisite', (command, guidance) => {
    const result = run([...command.split(' '), projectDir()], {
      VERCEL: '',
      UPWIND_BUILD_TARGET: '',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(guidance);
    expect(result.stdout).not.toContain(guidance);
  });

  it('leaves the human introduction out of a JSON check', () => {
    const result = run(['preview', '--check', '--json', projectDir()]);

    expect(JSON.parse(result.stdout)).toMatchObject({
      command: 'preview',
      ok: false,
      diagnostics: { stage: 'no-build', next: 'upwind build' },
    });
    expect(result.stderr).not.toContain('check it, then exit');
  });

  it('spells out the storage choice before asking for confirmation', () => {
    const dir = projectDir();
    const keep = run(['destroy', dir]);
    const remove = run(['destroy', dir, '--include-storage']);

    expect(keep.status).toBe(1);
    expect(remove.status).toBe(1);
    expect(keep.stderr).toContain('keeps its D1, KV and R2 storage');
    expect(remove.stderr).toContain('Nothing was deleted');
    expect(remove.stderr).toContain('managed D1 and KV data');
    expect(remove.stderr).toContain('run it with --yes');
  });
});

describe('`upwind deploy --json`', () => {
  it('reports conflicting static flags in JSON', () => {
    const result = run(['deploy', '--static-assets', '--keep', '3', '--json']);

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      stage: 'refused-before-build',
      // Everything there is to put right, not the first of it.
      problems: [
        expect.stringContaining('--keep'),
        expect.stringContaining('CLOUDFLARE_API_TOKEN'),
      ],
    });
  });

  it('refuses a static deploy without credentials before building', () => {
    const result = run(['deploy', '--static-assets', '--json']);

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ stage: 'no-credentials' });
    expect(result.stderr).toContain('CLOUDFLARE_API_TOKEN is not set');
  });

  it('prints one JSON object of the plan on stdout, and the plan in words on stderr', async () => {
    const dir = await builtProject();
    const result = run(['deploy', dir, '--dry-run', '--prebuilt', '--json']);
    const parsed = JSON.parse(result.stdout) as Record<string, unknown>;

    expect(result.status).toBe(0);
    expect(parsed).toMatchObject({
      command: 'deploy',
      ok: true,
      exitCode: 0,
      mode: 'dry-run',
      stage: 'dry-run',
      project: 'shop',
      plan: {
        accountRead: false,
        functions: [
          {
            name: 'app',
            worker: expect.stringMatching(/^shop-.*-app$/u) as string,
            bytes: expect.any(Number) as number,
          },
        ],
        projectWorkers: [
          'shop-edge',
          'shop-cache',
          'shop-cache-read',
          'shop-prefetch',
          'shop-agent',
        ],
        workers: { create: { estimate: true, first: 6, later: 1 }, projectAtMost: 12 },
      },
    });

    expect(result.stderr).toMatch(/upwind: shop, deployment dpl_/u);
  });

  it('prints one JSON object on stdout for a run that fails, with the summary in it', async () => {
    const dir = projectWith({ adapterVersion: await ownVersion(), packageName: 'shop' });
    const result = run(['deploy', dir, '--json']);
    const parsed = JSON.parse(result.stdout) as Record<string, unknown>;

    expect(result.status).toBe(1);
    expect(parsed).toMatchObject({
      command: 'deploy',
      ok: false,
      exitCode: 1,
      stage: 'no-credentials',
      problems: [expect.stringMatching(/CLOUDFLARE_API_TOKEN is not set/u)],
      diagnostics: { command: 'deploy', stage: 'no-credentials', error: 'exit-1' },
    });

    expect(result.stderr).toMatch(/the deploy stopped before building/u);
    // The summary names no path of the project's, here or on stderr.
    expect(JSON.stringify(parsed['diagnostics'])).not.toContain(dir);
    expect(result.stderr.split('summary of this failure', 2)[1]).not.toContain(dir);
  });

  it('keeps stdout empty of anything but the result where the run throws', () => {
    const result = run(['deploy', projectDir(), '--json', '--prebuilt', '--dry-run']);
    const parsed = JSON.parse(result.stdout) as Record<string, unknown>;

    expect(result.status).toBe(1);
    expect(parsed).toMatchObject({ ok: false, exitCode: 1, command: 'deploy' });
  });
});

describe('a token no request can carry', () => {
  it.each([
    ['deploy', '--dry-run', '--prebuilt', '--json'],
    ['deployments', '--json'],
    ['rollback'],
    ['destroy', '--yes'],
  ])('is refused by `upwind %s`, and printed nowhere', async (command, ...options) => {
    const dir = await builtProject();
    const result = run([command, dir, ...options], {
      CLOUDFLARE_API_TOKEN: 'cfut_first-line\nsecond-line',
      CLOUDFLARE_ACCOUNT_ID: 'account',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(
      /^upwind: CLOUDFLARE_API_TOKEN holds a character no request can carry in a header/mu,
    );
    expect(`${result.stdout}${result.stderr}`).not.toMatch(/first-line|second-line/u);
  });

  it('is nothing to a command that reaches no account', () => {
    const result = run(['deploy', '--help'], { CLOUDFLARE_API_TOKEN: 'first\nsecond' });

    expect(result.status).toBe(0);
  });
});

describe('arguments a command with --json could not use', () => {
  it('end with one JSON result where --json was given, and with none where it was not', () => {
    const json = run(['deploy', '--json', '--keep=51']);
    const plain = run(['deploy', '--keep=51']);
    const after = run(['deploy', '--keep=51', '--', '--json']);

    expect(json.status).toBe(1);
    expect(JSON.parse(json.stdout)).toMatchObject({
      command: 'deploy',
      ok: false,
      exitCode: 1,
      error: { message: expect.stringContaining('--keep takes a whole number') as unknown },
    });

    expect({ plain: plain.stdout, after: after.stdout }).toStrictEqual({ plain: '', after: '' });
    expect(JSON.parse(run(['build', '--json', '--target=edge']).stdout)).toMatchObject({
      command: 'build',
      ok: false,
      exitCode: 1,
      error: { message: expect.stringContaining('`--target` must be') as unknown },
    });
    // A command that has no such result.
    expect(run(['dev', '--json']).stdout).toBe('');
  });
});

describe('a JSON result too long for a pipe', () => {
  it('is written whole before a run that ends with process.exit ends', () => {
    // As `preview --check` and `inspect` end: the result, then `process.exit` at once.
    // An address: Node.js takes `C:` ahead of a path for the name of a protocol.
    const output = pathToFileURL(path.join(import.meta.dirname, '../src/output.ts')).href;
    const script = [
      `const { finishJson, setJson, startJsonOutput } = await import(${JSON.stringify(output)});`,
      "startJsonOutput('preview');",
      "setJson({ notJudged: Array.from({ length: 4000 }, (_, i) => '/a-long-path/' + i + '/' + 'x'.repeat(40)) });",
      'await finishJson(0);',
      'process.exit(0);',
    ].join('\n');
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
      encoding: 'utf8',
    });
    const parsed = JSON.parse(result.stdout) as { notJudged: unknown[] };

    expect(result.stdout.length).toBeGreaterThan(65_536);
    expect(parsed.notJudged).toHaveLength(4000);
  });
});

describe("a failed run's summary", () => {
  afterEach(() => {
    resetStage();
  });

  it('holds versions, the system, the stage, an identifier and the next command alone', () => {
    recordStage('refused-locally');
    const error = Object.assign(new Error('/home/alice/shop: token sk_live_123 refused'), {
      code: 'ENOENT',
    });
    const diagnostics = diagnosticsOf({ version: '1.2.3', command: 'deploy', exitCode: 1, error });

    expect(diagnostics).toStrictEqual({
      upwind: '1.2.3',
      node: process.versions.node,
      os: `${process.platform} ${process.arch}`,
      command: 'deploy',
      stage: 'refused-locally',
      error: 'Error:ENOENT',
      next: 'upwind deploy --dry-run',
    });

    const printed = describeDiagnostics(diagnostics);

    expect(printed).not.toMatch(/alice|sk_live|\/home/u);
  });

  it('takes no stage that is not a word of the CLI’s own', () => {
    recordStage('/home/alice/secret');

    expect(diagnosticsOf({ version: '1', command: 'deploy', exitCode: 3 }).stage).toBe('finished');
  });

  it('names an API failure by its codes, and an error of no known kind by none of its words', () => {
    const api = new CloudflareApiError('account 0123abcd is not yours', {
      status: 403,
      codes: [10_000],
    });
    const unknown = new SyntaxError('x');
    Object.defineProperty(unknown, 'name', { value: 'MyCompanyInternalError' });
    const coded = Object.assign(new Error('x'), { code: 'not a code /home' });

    expect(errorIdentifier(api)).toBe('cloudflare-api-10000');
    expect(errorIdentifier(unknown)).toBe('OtherError');
    expect(errorIdentifier(coded)).toBe('Error');
  });
});
