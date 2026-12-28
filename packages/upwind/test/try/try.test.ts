import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { finishJson, resetJsonOutput, startJsonOutput } from '../../src/output.ts';
import type { TryOptions } from '../../src/try/args.ts';
import { runTry } from '../../src/try/command.ts';
import { type Fixture, OPEN_NEXT, PLAIN, UNSUPPORTED, written } from '../migrate/fixtures.ts';
import { alive } from '../process-alive.ts';

/**
 * `upwind try` around the programs it runs, which are stood in for: a `pnpm` on the PATH, and an
 * `upwind` whose build, check and pages end as the test says. What is real is the copy, what it is
 * made of, what the programs are given, and what the project looks like after.
 */

const MADE = mkdtempSync(path.join(tmpdir(), 'upwind-try-test-'));
const ROOT = realpathSync(MADE);

/** How each program of a run ends. */
interface Ends {
  readonly install?: {
    readonly exit?: number;
    readonly says?: string;
    /** What it puts in its settings. */
    readonly writes?: string;
    readonly hangs?: boolean;
    /** Whether it leaves a program running that holds its output. */
    readonly leaves?: boolean;
  };
  readonly build?: { readonly exit?: number; readonly says?: string };
  readonly check?: Readonly<Record<string, unknown>>;
  readonly checkExit?: number;
  readonly routes?: Readonly<Record<string, string>>;
  readonly inspectExit?: number;
  readonly short?: boolean;
  readonly pages?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

/** A program as it was started. */
interface Started {
  readonly program: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  /** What was beside it in its directory. */
  readonly files: readonly string[];
  /** What the file it was given with `--env-file` holds. */
  readonly variables?: Readonly<Record<string, string>>;
}

interface Stand {
  readonly bin: string;
  readonly cli: string;
  readonly started: () => Started[];
}

/** What a pnpm install is told, whichever pnpm it is. */
const INSTALL_FLAGS = ['--no-frozen-lockfile', '--config.strictDepBuilds=false'];
const PASSED = { build: { judged: 3, passed: 3, failed: 0, notJudged: 0 }, failures: [] };

/** The two programs, ending as the test says, each noting how it was started. */
function standIn(ends: Ends): Stand {
  const dir = mkdtempSync(path.join(ROOT, 'stand-'));
  const log = path.join(dir, 'started.jsonl');
  const program = (name: string, body: string): string => {
    const file = path.join(dir, name);
    writeFileSync(
      file,
      String.raw`#!${process.execPath}
const fs = require('node:fs');
const ends = ${JSON.stringify({ check: PASSED, ...ends })};
const args = process.argv.slice(2);
if (args[0] !== '--version') {
  const files = fs.readdirSync('.', { recursive: true }).filter((file) => !file.startsWith('node_modules'));
  const given = args.indexOf('--env-file');
  const variables = given === -1 ? undefined : require('node:util').parseEnv(fs.readFileSync(args[given + 1], 'utf8'));
  fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ program: ${JSON.stringify(name)}, args, cwd: process.cwd(), env: process.env, files, variables }) + '\n');
}
${body}
`,
    );
    chmodSync(file, 0o755);
    return file;
  };
  program(
    'pnpm',
    `if (args[0] === '--version') console.log('12.18.0');
if (args[0] === 'install') {
  if (ends.install?.says) console.error(ends.install.says);
  if (ends.install?.writes) fs.appendFileSync('pnpm-workspace.yaml', ends.install.writes);
  if (ends.install?.leaves) {
    const left = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
    fs.writeFileSync(${JSON.stringify(path.join(dir, 'left.pid'))}, String(left.pid));
    left.unref();
  }
  if (ends.install?.hangs) setInterval(() => {}, 1000);
  else {
    fs.mkdirSync('node_modules', { recursive: true });
    process.exitCode = ends.install?.exit ?? 0;
  }
}`,
  );
  program('npx', "fs.mkdirSync('node_modules', { recursive: true });");
  const cli = program(
    'upwind.cjs',
    `if (args[0] === 'build') {
  if (ends.build?.says) console.error(ends.build.says);
  process.exitCode = ends.build?.exit ?? 0;
} else if (args[0] === 'preview') {
  console.log(JSON.stringify(ends.check));
  process.exitCode = ends.checkExit ?? 0;
} else {
  const answer = ends.pages?.[args[1]] ?? { status: 200, outcome: 'answered' };
  const answers = ends.short ? [answer] : [{ status: 200, outcome: 'answered' }, answer];
  console.log(JSON.stringify({ matchedRoute: ends.routes?.[args[1]], answers }));
  process.exitCode = ends.inspectExit ?? 0;
}`,
  );
  return {
    bin: dir,
    cli,
    started: () => {
      return existsSync(log)
        ? readFileSync(log, 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line) as Started)
        : [];
    },
  };
}

/**
 * What Git is told in every call. From 2.47 on, it looks after a repository in the background once a
 * commit has returned, and the lock it holds for that was gone again as `treeOf` came to read it.
 */
const GIT_SETTINGS = ['user.name=t', 'user.email=t@example.com', 'maintenance.auto=false'].flatMap(
  (setting) => ['-c', setting],
);

function git(dir: string, ...args: readonly string[]): string {
  return execFileSync('git', [...GIT_SETTINGS, ...args], { cwd: dir, encoding: 'utf8' });
}

/** The fixture as a repository with one commit of it. */
function repository(fixture: Fixture): string {
  const dir = realpathSync(written(fixture));
  git(dir, 'init', '--quiet');
  git(dir, 'add', '--all');
  git(dir, 'commit', '--quiet', '--message', 'the app');
  return dir;
}

/** Every file of the project and its text, Git's own among them. */
function treeOf(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .map((file) => [path.relative(dir, file), readFileSync(file, 'utf8')]),
  );
}

/** The directories runs left; the fixtures are written beside them. */
function left(scratch: string): string[] {
  return readdirSync(scratch).filter((name) => name.startsWith('upwind-try-'));
}

/** The report, as much of it as is looked at here. */
interface Reported {
  readonly ok: boolean;
  readonly verdict: string;
  readonly stage: string;
  readonly app: string;
  readonly source?: {
    readonly from: string;
    readonly uncommitted: readonly string[];
    readonly envFilesLeftOut: readonly string[];
  };
  readonly check?: {
    readonly failures: readonly { readonly path: string; readonly reason: string }[];
  };
  readonly verified?: readonly string[];
  readonly writtenByInstall?: readonly {
    readonly file: string;
    readonly what: readonly string[];
  }[];
  readonly notVerified?: readonly { readonly what: string; readonly why: string }[];
  readonly pages: readonly { readonly path: string; readonly verdict: string }[];
  readonly originalUnchanged?: boolean;
  readonly copy?: string;
  readonly next: readonly string[];
  readonly needsDecision: boolean;
  readonly retryable: boolean;
  readonly error?: {
    readonly message?: string;
    readonly code?: string;
    readonly hint?: string;
    readonly log?: string;
  };
}

const json = (value: unknown): string => `${JSON.stringify(value, undefined, 2)}\n`;
const appOf = (name: string): string =>
  json({ name, scripts: { build: 'next build' }, dependencies: { next: '16.5.3' } });
/** The app as it is committed: with no `node_modules`. */
const COMMITTED: Fixture = Object.fromEntries(
  Object.entries(PLAIN).filter(([file]) => !file.startsWith('node_modules/')),
);

/** The app, with a version of pnpm its manifest pins. */
function pinning(version: string): Fixture {
  const manifest = JSON.parse(COMMITTED['package.json'] ?? '') as Record<string, unknown>;
  const packageManager = `pnpm@${version}+sha512.abc`;
  return { ...COMMITTED, 'package.json': json({ ...manifest, packageManager }) };
}

/** The fixture, as an app of a repository. */
function asStore(fixture: Fixture): Fixture {
  return Object.fromEntries(
    Object.entries(fixture).map(([file, text]) => [path.join('apps/store', file), text]),
  );
}

/** A run on the project, and its report: what `--json` prints. */
async function tried(
  projectDir: string,
  stand: Stand,
  options: Partial<TryOptions> = {},
): Promise<Reported & { readonly exit: number }> {
  vi.stubEnv('PATH', `${stand.bin}${path.delimiter}${process.env['PATH'] ?? ''}`);
  let printed = '';
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation((text, ...rest) => {
    printed += String(text);
    const done = rest.at(-1);
    if (typeof done === 'function') {
      done();
    }
    return true;
  });
  startJsonOutput('try');
  const exit = await runTry(
    { projectDir, paths: [], envFiles: [], keep: false, json: true, ...options },
    [process.execPath, stand.cli],
  );
  await finishJson(exit);
  resetJsonOutput();
  stdout.mockRestore();
  return { exit, ...(JSON.parse(printed) as Reported) };
}

describe.skipIf(process.platform === 'win32')('`upwind try`', () => {
  let scratch: string;
  let progress: string;

  beforeEach(() => {
    // The directories a run makes are looked for here, and not among another run's.
    scratch = mkdtempSync(path.join(ROOT, 'tmp-'));
    vi.stubEnv('TMPDIR', scratch);
    vi.spyOn(console, 'error').mockReturnValue(undefined);
    progress = '';
    vi.spyOn(process.stderr, 'write').mockImplementation((line) => {
      progress += String(line);
      return true;
    });
  });

  afterEach(() => {
    resetJsonOutput();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('explains the copy before installing and flags the command that would edit the app', async () => {
    const projectDir = repository(COMMITTED);
    writeFileSync(path.join(projectDir, 'new.ts'), 'uncommitted');
    const stand = standIn({});
    vi.stubEnv('PATH', `${stand.bin}${path.delimiter}${process.env['PATH'] ?? ''}`);
    const log = vi.spyOn(console, 'log').mockReturnValue();

    await runTry({ projectDir, paths: [], envFiles: [], keep: false, json: false }, [
      process.execPath,
      stand.cli,
    ]);

    const report = log.mock.calls.flat().join('\n');

    expect(progress).toContain(
      "Nothing gets deployed.\nWe'll install dependencies and run your code in a temporary copy.",
    );
    expect(progress.indexOf('temporary copy')).toBeLessThan(
      progress.indexOf('Installing dependencies in the copy'),
    );
    expect(progress).toContain('Uncommitted changes stay out of the copy.');
    expect(progress).toContain('Checking the build on local Workers');
    expect(report).toContain('3 of 3 build checks passed\n  / returned HTTP 200');
    expect(report).toContain('We found no changes to your original project.');
    expect(report).toContain('Your app passed the checks we ran on local Workers.');
    expect(report).toContain('This command edits your files.\n  npx upwind@');
  });

  it('tries the current commit in a copy, leaves the project as it was, and the copy nowhere', async () => {
    const dir = repository({ ...COMMITTED, '.env': 'KEY=committed\n', '.env.example': 'KEY=\n' });
    writeFileSync(path.join(dir, 'app/page.tsx'), 'changed since');
    writeFileSync(path.join(dir, 'new.ts'), 'added since');
    writeFileSync(path.join(dir, '.env.local'), 'KEY=mine\n');
    const before = treeOf(dir);
    const stand = standIn({});

    const report = await tried(dir, stand);

    expect(progress).not.toContain("Let's see how");
    expect(report).toMatchObject({
      exit: 0,
      ok: true,
      verdict: 'works',
      originalUnchanged: true,
      source: {
        from: 'commit',
        uncommitted: ['app/page.tsx', 'new.ts'],
        envFilesLeftOut: ['.env', '.env.local'],
      },
      needsDecision: true,
    });
    expect(report.next).toStrictEqual([
      expect.stringMatching(/^npx upwind@\S+ migrate \S+ --apply$/u),
    ]);
    expect(report.notVerified?.map(({ what }) => what)).toContain('a deployment');
    expect(treeOf(dir)).toStrictEqual(before);
    expect(left(scratch)).toStrictEqual([]);
  });

  it('gives the copy what the commit has, but for its files of variables', async () => {
    const dir = repository({ ...COMMITTED, '.env': 'KEY=committed\n', '.env.example': 'KEY=\n' });
    writeFileSync(path.join(dir, 'new.ts'), 'added since');
    writeFileSync(path.join(dir, '.env.local'), 'KEY=mine\n');
    const stand = standIn({});
    await tried(dir, stand);
    const [install, build] = stand.started();

    expect(install?.args[0]).toBe('install');
    expect(install?.cwd.startsWith(scratch)).toBe(true);
    expect(install?.files).toContain('.env.example');
    expect(
      ['new.ts', '.env', '.env.local'].filter((file) => install?.files.includes(file) === true),
    ).toStrictEqual([]);
    expect(build?.args[0]).toBe('build');
  });

  it('gives its programs nothing of the shell but what they need, and a file’s variables where asked', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_shell');
    vi.stubEnv('CLOUDFLARE_API_TOKEN', 'token');
    vi.stubEnv('NPM_TOKEN', 'npm');
    const dir = repository(COMMITTED);
    const values = path.join(ROOT, 'values.env');
    writeFileSync(values, 'API_KEY=dummy-value-for-test\nCLOUDFLARE_API_TOKEN=token\n');
    const stand = standIn({
      build: { exit: 1, says: 'cannot reach it with dummy-value-for-test' },
    });

    const report = await tried(dir, stand, { envFiles: [values] });
    const started = stand.started();

    for (const { env } of started) {
      expect(Object.keys(env)).not.toContain('STRIPE_SECRET_KEY');
      expect(Object.keys(env)).not.toContain('CLOUDFLARE_API_TOKEN');
      expect(Object.keys(env)).not.toContain('NPM_TOKEN');
      expect(env['UPWIND_TELEMETRY_DISABLED']).toBe('1');
    }

    expect(started.map(({ env }) => env['API_KEY'])).toStrictEqual([
      undefined,
      'dummy-value-for-test',
    ]);
    expect(report).toMatchObject({ exit: 1, verdict: 'fails', stage: 'build-failed' });
    expect(report.error?.log).toBe('cannot reach it with <API_KEY>');
  });

  it('takes the one app of a workspace, with the workspace around it, and chooses none of two', async () => {
    const workspace: Fixture = {
      'package.json': json({ name: 'acme', packageManager: 'pnpm@12.18.0' }),
      'pnpm-workspace.yaml': "packages:\n  - '*/*'\n",
      'packages/ui/index.ts': '',
      'clients/store/package.json': appOf('store'),
    };
    const stand = standIn({});
    const report = await tried(repository(workspace), stand);
    const [install, build] = stand.started();

    expect(report.verdict).toBe('works');
    expect(report.app).toMatch(/clients\/store$/u);
    expect(install?.files).toContain('packages/ui/index.ts');
    expect(build?.cwd).toBe(path.join(install?.cwd ?? '', 'clients/store'));

    const none = standIn({});
    const two = await tried(
      repository({ ...workspace, 'clients/admin/package.json': appOf('admin') }),
      none,
    );

    expect(two).toMatchObject({
      exit: 1,
      verdict: 'stopped',
      stage: 'not-migratable',
      needsDecision: true,
      next: [],
      error: { code: 'not-an-app' },
    });
    expect(none.started()).toStrictEqual([]);
  });

  it('takes the one app of the commit, whatever was added beside it since', async () => {
    const dir = repository({
      'package.json': json({ name: 'acme' }),
      'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n",
      ...asStore(COMMITTED),
    });
    mkdirSync(path.join(dir, 'apps/admin'));
    writeFileSync(path.join(dir, 'apps/admin/package.json'), appOf('admin'));
    writeFileSync(path.join(dir, 'apps/store/.env'), 'A=1\n');
    const stand = standIn({});
    const report = await tried(dir, stand);

    expect(report).toMatchObject({ verdict: 'works', source: { from: 'commit' } });
    expect(report).not.toHaveProperty('blockers');
    expect(report.app).toMatch(/apps\/store$/u);
    expect(JSON.stringify(report)).toContain('apps/store/.env');
    expect(stand.started()[1]?.cwd).toMatch(/copy\/apps\/store$/u);
  });

  it('takes the commit’s app where the project no longer has its directory', async () => {
    const dir = repository({
      'package.json': json({ name: 'acme' }),
      'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n",
      ...asStore(COMMITTED),
    });
    rmSync(path.join(dir, 'apps/store'), { recursive: true });

    await expect(tried(dir, standIn({}))).resolves.toMatchObject({ verdict: 'works' });
  });

  it.each([
    'next build --webpack site',
    'next build site "--webpack"',
    String.raw`next build .\site --webpack`,
    String.raw`next build --webpack ".\site"`,
  ])('builds and checks the project named by `%s`', async (buildScript) => {
    const manifest = JSON.parse(COMMITTED['package.json'] ?? '') as Record<string, unknown>;
    const files = {
      ...COMMITTED,
      'package.json': json({ ...manifest, scripts: { build: buildScript } }),
      'site/app/page.tsx': '',
    };
    const stand = standIn({});
    const report = await tried(repository(files), stand);
    const [, build, check] = stand.started();

    expect(report.verdict).toBe('works');
    expect(build?.args.slice(0, 2)).toStrictEqual(['build', '--webpack']);
    expect(build?.args[2]).toMatch(/copy\/site$/u);
    expect(check?.args[1]).toBe(build?.args[2]);
    expect(JSON.stringify(report)).toContain('upwind build --webpack site');
  });

  it('builds and asks the directory the build script names', async () => {
    const manifest = JSON.parse(COMMITTED['package.json'] ?? '') as Record<string, unknown>;
    const files = {
      ...COMMITTED,
      'package.json': json({ ...manifest, scripts: { build: 'next build site' } }),
      'site/app/page.tsx': '',
    };
    const stand = standIn({});
    const report = await tried(repository(files), stand);
    const [, build, check, page] = stand.started();

    expect(report.verdict).toBe('works');
    expect(build?.args[1]).toMatch(/copy\/site$/u);
    expect(check?.args[1]).toBe(build?.args[1]);
    expect(page?.args[2]).toBe(build?.args[1]);
    expect(JSON.stringify(report)).toContain('upwind build site');

    const out = json({ ...manifest, scripts: { build: 'next build ../site' } });
    const outside = await tried(repository({ ...files, 'package.json': out }), standIn({}));

    expect(outside).toMatchObject({ verdict: 'stopped', stage: 'not-migratable' });
    expect(JSON.stringify(report)).toContain('upwind preview site --check');
  });

  it('says how the install it ran is not the project’s own, and what it wrote', async () => {
    const install = {
      says: 'Ignored build scripts: esbuild@0.28.2, workerd@1.0.0.',
      writes: 'minimumReleaseAgeExclude:\n  - upwind@0.8.0\n',
    };
    const report = await tried(repository(COMMITTED), standIn({ install }));

    expect(report.verdict).toBe('works');
    expect(report.verified?.[0]).toContain(
      '`pnpm install --config.strictDepBuilds=false` ends well — without ',
    );
    expect(report.verified?.[0]).toContain(' pnpm 11 and later stop it');
    expect(report.writtenByInstall?.map(({ file }) => file)).toStrictEqual(['pnpm-workspace.yaml']);
    expect(report.writtenByInstall?.[0]?.what[0]).toContain('- upwind@0.8.0');

    const failed = await tried(
      repository(COMMITTED),
      standIn({ install: { ...install, exit: 1 } }),
    );

    expect(failed).toMatchObject({ stage: 'install-failed', verified: [] });
    expect(failed.writtenByInstall).toStrictEqual(report.writtenByInstall);
  });

  it('reports a plain installation without claiming any workspace edits', async () => {
    const plain = await tried(repository(COMMITTED), standIn({}));

    expect(plain.verified?.[0]).toBe('`pnpm install` ends well');
    expect(plain.writtenByInstall).toStrictEqual([]);
  });

  it('finds the repository of an app it is given a link to', async () => {
    const dir = repository({ 'README.md': '', ...asStore(COMMITTED) });
    const link = path.join(scratch, 'store');
    symlinkSync(path.join(dir, 'apps/store'), link);
    const stand = standIn({});
    const report = await tried(link, stand);

    expect(report).toMatchObject({ verdict: 'works', source: { from: 'commit' } });
    expect(stand.started()[1]?.cwd).toMatch(/copy\/apps\/store$/u);
  });

  it('writes through no link that leads out of the copy, and names it', async () => {
    const shared = path.join(scratch, 'shared.gitignore');
    writeFileSync(shared, '/theirs\n');
    const dir = realpathSync(written({ ...COMMITTED, 'docs/a.md': '' }));
    rmSync(path.join(dir, '.gitignore'), { force: true });
    symlinkSync(shared, path.join(dir, '.gitignore'));
    symlinkSync('../..', path.join(dir, 'docs/up'));
    symlinkSync('docs/a.md', path.join(dir, 'README.md'));
    git(dir, 'init', '--quiet');
    git(dir, 'add', '--all');
    git(dir, 'commit', '--quiet', '--message', 'links');
    const stand = standIn({});
    const report = await tried(dir, stand);

    expect(report.verdict).toBe('works');
    expect(readFileSync(shared, 'utf8')).toBe('/theirs\n');
    expect(report.notVerified?.map(({ what }) => what)).toContain(
      'what is behind links that lead out of the project: .gitignore, docs/up',
    );
    expect(stand.started()[0]?.files).toContain('README.md');
    expect(stand.started()[0]?.files).not.toContain('docs/up');
  });

  it('installs with the version of the package manager the project pins, through npx where the PATH has another', async () => {
    const same = standIn({});
    await tried(repository(pinning('12.18.0')), same);
    const other = standIn({});
    await tried(repository(pinning('9.1.0')), other);

    expect(same.started()[0]?.program).toBe('pnpm');
    expect(other.started()[0]).toMatchObject({
      program: 'npx',
      args: ['--yes', '--package', 'pnpm@9.1.0', '--', 'pnpm', 'install', ...INSTALL_FLAGS],
    });
  });

  it('gives the check and the pages the variables too, but for a Cloudflare credential, and keeps none', async () => {
    const values = path.join(scratch, 'values.env');
    writeFileSync(
      values,
      `A="it's # one"\nCLOUDFLARE_API_TOKEN=token\nB='two\nlines'\nC=x'\`\\n"y\nD=x'\`\\ny\n`,
    );
    const stand = standIn({});
    const { copy = '' } = await tried(repository(COMMITTED), stand, {
      envFiles: [values],
      keep: true,
    });
    const [check, page] = stand.started().slice(2);
    const given = check?.args.at(-1) ?? '';

    expect(check?.args.at(-2)).toBe('--env-file');
    expect(page?.args.slice(-2)).toStrictEqual(['--env-file', given]);
    expect(check?.variables).toStrictEqual({
      A: "it's # one",
      B: 'two\nlines',
      C: `x'\`\\n"y`,
      D: `x'\`\\ny`,
    });
    expect(path.dirname(given)).toBe(path.dirname(copy));
    expect(existsSync(given)).toBe(false);
  });

  it('takes an app that has Next.js from its workspace’s root, before the copy is installed', async () => {
    const dir = repository({
      'package.json': json({ name: 'acme', devDependencies: { next: '16.5.3' } }),
      'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n",
      'apps/web/package.json': json({ name: 'web', scripts: { build: 'next build' } }),
      'apps/web/app/page.tsx': '',
    });
    const report = await tried(path.join(dir, 'apps/web'), standIn({}));

    expect(report.verdict).toBe('works');
  });

  it('refuses a temporary directory inside a workspace, which an install would change', async () => {
    const outer = realpathSync(written({ 'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n" }));
    vi.stubEnv('TMPDIR', outer);
    const stand = standIn({});
    const report = await tried(repository(COMMITTED), stand);

    expect(report).toMatchObject({ verdict: 'stopped', stage: 'copy-failed' });
    expect(report.error?.message).toContain('name another directory with TMPDIR');
    expect(stand.started()).toStrictEqual([]);
  });

  it('runs nothing where the commit’s Next.js is not one upwind builds', async () => {
    const stand = standIn({});
    const report = await tried(repository(UNSUPPORTED), stand);

    expect(report).toMatchObject({ error: { code: 'next-unsupported' }, needsDecision: true });
    expect(stand.started()).toStrictEqual([]);
  });

  it('copies a project that is in no commit, but what was written by a tool', async () => {
    const dir = realpathSync(
      written({ ...PLAIN, '.next/x': '', '.arkor/bundle.json': '{}', '.env': 'A=1\n' }),
    );
    const stand = standIn({});
    const report = await tried(dir, stand);

    expect(report).toMatchObject({ verdict: 'works', source: { from: 'files' } });
    expect(new Set(stand.started()[0]?.files)).toStrictEqual(
      new Set([
        '.gitignore',
        'app',
        'app/page.tsx',
        'next.config.ts',
        'package.json',
        'pnpm-lock.yaml',
      ]),
    );
  });

  it('copies nothing Git ignores of a project in no repository, or in one that ignores it', async () => {
    const files = { ...PLAIN, '.gitignore': 'dump/\n', 'dump/big.sql': '', 'lib/dump/a': '' };
    const alone = standIn({});
    await tried(written(files), alone);
    const outer = repository({ '.gitignore': '/apps/\n', 'README.md': '' });
    const below = Object.entries(asStore(files));
    for (const [file, text] of below) {
      mkdirSync(path.dirname(path.join(outer, file)), { recursive: true });
      writeFileSync(path.join(outer, file), text);
    }
    const ignored = standIn({});
    await tried(path.join(outer, 'apps/store'), ignored);

    for (const stand of [alone, ignored]) {
      const copy = stand.started()[0]?.files ?? [];

      expect(copy).toContain('app/page.tsx');
      expect(copy.filter((file) => file.includes('dump'))).toStrictEqual([]);
    }
  });

  it('judges the Next.js of the commit, whatever is installed in the project', async () => {
    const dir = repository(COMMITTED);
    mkdirSync(path.join(dir, 'node_modules/next'), { recursive: true });
    writeFileSync(
      path.join(dir, 'node_modules/next/package.json'),
      json({ name: 'next', version: '15.0.0' }),
    );
    const report = await tried(dir, standIn({}));

    expect(report.verdict).toBe('works');
  });

  it('stops at an install that fails, with what is known to follow', async () => {
    const dir = repository(COMMITTED);
    const failing = async (says: string): Promise<Reported> =>
      tried(dir, standIn({ install: { exit: 1, says } }));

    await expect(failing('ERR_PNPM_NO_MATURE_MATCHING_VERSION')).resolves.toMatchObject({
      verdict: 'stopped',
      stage: 'install-failed',
      needsDecision: true,
      retryable: false,
      error: { code: 'release-too-new' },
    });
    await expect(failing('getaddrinfo EAI_AGAIN registry')).resolves.toMatchObject({
      retryable: true,
      error: { code: 'network' },
    });

    const unknown = await failing('something else');

    expect(unknown).toMatchObject({ needsDecision: false, retryable: false });
    expect(unknown.error?.code).toBeUndefined();
    expect(left(scratch)).toStrictEqual([]);
  });

  it('names OpenNext’s calls as what may have failed a build', async () => {
    const fixture = Object.fromEntries(
      Object.entries(OPEN_NEXT).filter(([file]) => !file.startsWith('node_modules/')),
    );
    const report = await tried(repository(fixture), standIn({ build: { exit: 1 } }));

    expect(report.error?.code).toBe('opennext-context');
    expect(report.error?.hint).toContain('app/api/repos/route.ts');
  });

  it('takes a build’s refused connection for no failure of the network', async () => {
    const ends = { build: { exit: 1, says: 'Error: connect ECONNREFUSED 127.0.0.1:5432' } };
    const report = await tried(repository(COMMITTED), standIn(ends));

    expect(report).toMatchObject({ stage: 'build-failed', retryable: false });
    expect(report.error?.code).toBeUndefined();
    expect(report.error?.log).toContain('ECONNREFUSED');
  });

  it('says which Git submodules the copy has not', async () => {
    const dir = repository(COMMITTED);
    const commit = git(dir, 'rev-parse', 'HEAD').trim();
    git(dir, 'update-index', '--add', '--cacheinfo', `160000,${commit},packages/shared`);
    git(dir, 'commit', '--quiet', '--message', 'a submodule');
    const report = await tried(dir, standIn({}));

    expect(report.notVerified?.map(({ what }) => what)).toContain(
      'what is in the Git submodules: packages/shared',
    );
  });

  it('calls no app working that answered badly, or of which nothing was judged', async () => {
    const dir = repository(COMMITTED);
    const nothing = { build: { judged: 0, passed: 0 }, failures: [], notJudged: [] };
    const page = (status: number, outcome: string): Ends => {
      return {
        check: nothing,
        pages: { '/': { status, outcome } },
      };
    };
    const cases: readonly (readonly [Ends, string, string])[] = [
      [
        {
          check: {
            build: { judged: 3, passed: 2 },
            failures: [{ path: '/blog', reason: 'answered 500' }],
          },
        },
        'fails',
        'checks-failed',
      ],
      [{ pages: { '/': { status: 500, outcome: 'server-error' } } }, 'fails', 'checks-failed'],
      [{ pages: { '/': { status: 200, outcome: 'incomplete' } } }, 'fails', 'checks-failed'],
      // A check that failed and names no path is not a pass.
      [{ checkExit: 1 }, 'fails', 'checks-failed'],
      [{ check: { build: { judged: 3, passed: 2 } } }, 'fails', 'checks-failed'],
      [{ check: { build: { judged: 1, passed: 2 } } }, 'stopped', 'check-unfinished'],
      [page(307, 'redirect'), 'stopped', 'nothing-judged'],
      [page(401, 'refused'), 'stopped', 'nothing-judged'],
      [page(404, 'not-found'), 'stopped', 'nothing-judged'],
      [
        { check: { error: { message: 'the preview did not start' } } },
        'stopped',
        'check-unfinished',
      ],
    ];
    for (const [ends, verdict, stage] of cases) {
      await expect(tried(dir, standIn(ends))).resolves.toMatchObject({ exit: 1, verdict, stage });
    }
  });

  it('says of what failed that it ran without the project’s own values, and shows none', async () => {
    const dir = repository({ ...COMMITTED, '.env': 'SHOP_KEY=\n' });
    const failures = [{ path: '/api/shop', reason: 'answered 500: Error: refused key s3cr3t-key' }];
    const notJudged = [{ path: '/api/stock', reason: 'answered 500: Error: no s3cr3t-key here' }];
    const ends: Ends = {
      check: { build: { judged: 3, passed: 2 }, failures, notJudged },
      checkExit: 1,
    };
    const without = await tried(dir, standIn(ends));

    expect(without.error?.code).toBe('without-values');
    expect(without.error?.hint).toContain('We left out .env.');
    expect(without.error?.message).toBe('The build finished. 1 local check failed.');

    const given = path.join(scratch, 'given.env');
    writeFileSync(given, 'SHOP_KEY=s3cr3t-key\n');
    const report = await tried(dir, standIn(ends), { envFiles: [given] });

    expect(report.verdict).toBe('fails');
    expect(report.error?.hint).toBeUndefined();
    expect(JSON.stringify(report)).not.toContain('s3cr3t-key');
    expect(report.check?.failures).toStrictEqual([
      { path: '/api/shop', reason: 'answered 500: Error: refused key <SHOP_KEY>' },
    ]);
    expect(report.notVerified).toContainEqual({
      what: '/api/stock',
      why: 'answered 500: Error: no <SHOP_KEY> here',
    });
  });

  it('names the routes nothing was asked of, but those whose pages it asked', async () => {
    const dir = repository(COMMITTED);
    const routes = ['/', '/cart', '/blog/[slug]', '/docs/[[...path]]', '/shop/[...path]', '/api/a'];
    const notAsked = routes.map((route) => ({ path: route, reason: 'runs for each request' }));
    const stand = standIn({
      check: { ...PASSED, notAsked },
      routes: {
        '/': '/',
        '/cart': '/cart',
        '/api/a': '/api/a',
        '/blog/a': '/blog/[slug]',
        '/blog/a?q=1': '/blog/[slug]',
        '/docs': '/docs/[[...path]]',
        '/docs/a/b': '/docs/[[...path]]',
        '/shop/a': '/shop/[...path]',
        '/shop/a/b': '/shop/[...path]',
      },
    });
    const namedBy = async (paths: readonly string[]): Promise<string | undefined> => {
      const report = await tried(dir, stand, { paths });

      expect(report.verdict).toBe('works');

      const named = report.notVerified?.find(({ why }) => why.includes('no successful request'));
      return named?.what;
    };

    // The home page is asked in every run.
    await expect(namedBy([])).resolves.toBe(
      '/cart, /blog/[slug], /docs/[[...path]], /shop/[...path], /api/a',
    );
    await expect(namedBy(['/blog/a?q=1', '/docs', '/shop'])).resolves.toBe(
      '/cart, /shop/[...path], /api/a',
    );
    await expect(
      namedBy(['/cart', '/blog/a', '/docs', '/shop/a', '/api/a']),
    ).resolves.toBeUndefined();

    const { notVerified } = await tried(dir, stand, {
      paths: ['/cart', '/blog/a', '/docs/a/b', '/shop/a/b'],
    });

    expect(notVerified).toContainEqual({
      what: '/api/a',
      why: 'no successful request could be attributed to it: check a direct URL with --path',
    });
  });

  it('never credits another route for a static page, redirect or refused request', async () => {
    const routes = ['/shop/[slug]', '/[...path]'];
    const notAsked = routes.map((route) => ({ path: route, reason: 'runs for each request' }));
    const stand = standIn({
      check: { ...PASSED, notAsked },
      routes: { '/shop/login': '/shop/[slug]', '/shop/account': '/[...path]' },
      pages: {
        '/shop/login': { status: 302, outcome: 'redirect' },
        '/shop/account': { status: 401, outcome: 'refused' },
      },
    });
    const report = await tried(repository(COMMITTED), stand, {
      paths: ['/shop/about', '/shop/login', '/shop/account'],
    });

    expect(report.notVerified?.map(({ what }) => what)).toContain('/shop/[slug], /[...path]');
  });

  it.each([{ short: true }, { inspectExit: 1 }])(
    'does not pass on a partial report from inspect (%o)',
    async (ends) => {
      await expect(tried(repository(COMMITTED), standIn(ends))).resolves.toMatchObject({
        exit: 1,
        verdict: 'fails',
        pages: [{ path: '/', verdict: 'failed', why: 'inspect did not complete both requests' }],
      });
    },
  );

  it('asks each page it is given, one that is not there being a failure', async () => {
    const dir = repository(COMMITTED);
    const stand = standIn({ pages: { '/blog/b': { status: 404, outcome: 'not-found' } } });
    const report = await tried(dir, stand, { paths: ['/blog/a', '/blog/b'] });

    expect(report.verdict).toBe('fails');
    expect(report.pages.map((page) => [page.path, page.verdict])).toStrictEqual([
      ['/', 'worked'],
      ['/blog/a', 'worked'],
      ['/blog/b', 'failed'],
    ]);
  });

  it('keeps the copy where asked, and removes what a killed run left', async () => {
    const dir = repository(COMMITTED);
    const dead = path.join(scratch, 'upwind-try-left');
    const theirs = path.join(scratch, 'upwind-try-theirs');
    mkdirSync(dead);
    mkdirSync(theirs);
    const ended = spawn(process.execPath, ['--version'], { stdio: 'ignore' });
    await once(ended, 'exit');
    writeFileSync(path.join(dead, 'upwind-try.json'), json({ pid: ended.pid, kept: false }));

    const { copy = '' } = await tried(dir, standIn({}), { keep: true });

    expect(existsSync(path.join(copy, 'package.json'))).toBe(true);
    expect(existsSync(dead)).toBe(false);
    // Without the note, nothing says it is a run's.
    expect(existsSync(theirs)).toBe(true);

    await tried(dir, standIn({}));

    expect(existsSync(copy)).toBe(true);
  });

  it('ends what a program left running, however well it ended itself', async () => {
    const stand = standIn({ install: { leaves: true } });
    const report = await tried(repository(COMMITTED), stand);
    const pid = Number(readFileSync(path.join(stand.bin, 'left.pid'), 'utf8'));

    expect(report.verdict).toBe('works');

    // Ended by then, and gone once the system's first process has taken note.
    await vi.waitFor(
      () => {
        expect(alive(pid)).toBe(false);
      },
      { timeout: 10_000, interval: 50 },
    );
  }, 15_000);

  it('ends what it runs when interrupted, removes the copy, and says so', async () => {
    const dir = repository(COMMITTED);
    const stand = standIn({ install: { hangs: true } });
    const cli = path.join(import.meta.dirname, '../../src/cli.ts');
    const run = spawn(process.execPath, [cli, 'try', '--json'], {
      cwd: dir,
      env: {
        ...process.env,
        PATH: `${stand.bin}${path.delimiter}${process.env['PATH'] ?? ''}`,
        UPWIND_TELEMETRY_DISABLED: '1',
      },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let printed = '';
    run.stdout.setEncoding('utf8').on('data', (text: string) => {
      printed += text;
    });
    await vi.waitFor(
      () => {
        expect(stand.started()).toHaveLength(1);
      },
      { timeout: 20_000, interval: 50 },
    );
    run.kill('SIGINT');
    await once(run, 'close');

    expect(run.exitCode).toBe(130);
    expect(JSON.parse(printed)).toMatchObject({
      ok: false,
      verdict: 'stopped',
      stage: 'interrupted',
      retryable: true,
      originalUnchanged: true,
    });
    expect(left(scratch)).toStrictEqual([]);
  }, 30_000);
});
