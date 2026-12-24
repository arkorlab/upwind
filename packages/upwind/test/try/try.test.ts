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

/**
 * `upwind try` around the programs it runs, which are stood in for: a `pnpm` on the PATH, and an
 * `upwind` whose build, check and pages end as the test says. What is real is the copy, what it is
 * made of, what the programs are given, and what the project looks like after.
 */

const MADE = mkdtempSync(path.join(tmpdir(), 'upwind-try-test-'));
const ROOT = realpathSync(MADE);

/** How each program of a run ends. */
interface Ends {
  readonly install?: { readonly exit?: number; readonly says?: string; readonly hangs?: boolean };
  readonly build?: { readonly exit?: number; readonly says?: string };
  readonly check?: Readonly<Record<string, unknown>>;
  readonly checkExit?: number;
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
}

interface Stand {
  readonly bin: string;
  readonly cli: string;
  readonly started: () => Started[];
}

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
  fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ program: ${JSON.stringify(name)}, args, cwd: process.cwd(), env: process.env, files }) + '\n');
}
${body}
`,
    );
    chmodSync(file, 0o755);
    return file;
  };
  program(
    'pnpm',
    `if (args[0] === 'install') {
  if (ends.install?.says) console.error(ends.install.says);
  if (ends.install?.hangs) setInterval(() => {}, 1000);
  else {
    fs.mkdirSync('node_modules', { recursive: true });
    process.exitCode = ends.install?.exit ?? 0;
  }
}`,
  );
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
  console.log(JSON.stringify({ answers: [{ status: 200, outcome: 'answered' }, answer] }));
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

function git(dir: string, ...args: readonly string[]): string {
  const who = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];
  return execFileSync('git', [...who, ...args], { cwd: dir, encoding: 'utf8' });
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
  readonly notVerified?: readonly { readonly what: string; readonly why: string }[];
  readonly pages: readonly { readonly path: string; readonly verdict: string }[];
  readonly originalUnchanged?: boolean;
  readonly copy?: string;
  readonly next: readonly string[];
  readonly needsDecision: boolean;
  readonly retryable: boolean;
  readonly error?: { readonly code?: string; readonly hint?: string; readonly log?: string };
}

const json = (value: unknown): string => `${JSON.stringify(value, undefined, 2)}\n`;
const appOf = (name: string): string =>
  json({ name, scripts: { build: 'next build' }, dependencies: { next: '16.5.3' } });
/** The app as it is committed: with no `node_modules`. */
const COMMITTED: Fixture = Object.fromEntries(
  Object.entries(PLAIN).filter(([file]) => !file.startsWith('node_modules/')),
);

/** The fixture, below a directory. */
function inside(dir: string, fixture: Fixture): Fixture {
  return Object.fromEntries(
    Object.entries(fixture).map(([file, text]) => [path.join(dir, file), text]),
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

  beforeEach(() => {
    // The directories a run makes are looked for here, and not among another run's.
    scratch = mkdtempSync(path.join(ROOT, 'tmp-'));
    vi.stubEnv('TMPDIR', scratch);
    vi.spyOn(console, 'error').mockReturnValue(undefined);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    resetJsonOutput();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('tries the current commit in a copy, leaves the project as it was, and the copy nowhere', async () => {
    const dir = repository({ ...COMMITTED, '.env': 'KEY=committed\n', '.env.example': 'KEY=\n' });
    writeFileSync(path.join(dir, 'app/page.tsx'), 'changed since');
    writeFileSync(path.join(dir, 'new.ts'), 'added since');
    writeFileSync(path.join(dir, '.env.local'), 'KEY=mine\n');
    const before = treeOf(dir);
    const stand = standIn({});

    const report = await tried(dir, stand);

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

  it('finds the repository of an app it is given a link to', async () => {
    const dir = repository({ 'README.md': '', ...inside('apps/store', COMMITTED) });
    const link = path.join(scratch, 'store');
    symlinkSync(path.join(dir, 'apps/store'), link);
    const stand = standIn({});
    const report = await tried(link, stand);

    expect(report).toMatchObject({ verdict: 'works', source: { from: 'commit' } });
    expect(stand.started()[1]?.cwd).toMatch(/copy\/apps\/store$/u);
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
    const fixture = { ...OPEN_NEXT, 'package.json': COMMITTED['package.json'] ?? '' };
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
