import { execFile, type ExecFileException, spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  claimQuestion,
  findGh,
  GH_ARGS,
  offerStar,
  runGh,
  SHOWN_FILE,
  skipReason,
  watchWarnings,
  STAR_QUESTION,
  STAR_URL,
  type Environment,
  type StarRun,
} from '../../src/star.ts';

/**
 * The question asked after a deploy that put a new deployment live: when it is asked and when not,
 * that it is asked once per machine, that only `y` or `Y` and Enter runs `gh` — once, with the fixed
 * arguments, never before — and that nothing of it changes how the run ends. Asked through a real
 * PTY, with a `gh` of the test's own that writes down how it was run, and a home and a PATH of the
 * test's own, so that no account of anyone's is reachable.
 */

const DRIVER = path.join(import.meta.dirname, 'driver.ts');
const LIVE: StarRun = {
  outcome: 'live',
  exitCode: 0,
  json: false,
  dryRun: false,
  buildOnly: false,
  warned: false,
};
const TTY = { stdin: { isTTY: true }, stdout: { isTTY: true }, stderr: { isTTY: true } };
/**
 * Python's own path, with its `pty` module: found before a session's PATH, which has no Python, is
 * given to anything. Empty where there is none, and the PTY suites are skipped.
 */
function pythonPath(): string {
  const found = spawnSync('python3', ['-c', 'import pty, sys; print(sys.executable)'], {
    encoding: 'utf8',
  });
  return found.status === 0 ? found.stdout.trim() : '';
}

function dir(prefix: string): string {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

/** A `gh` that writes how it was run to a log, and exits as told. */
function fakeGh(bin: string, log: string, body = 'exit 0'): void {
  mkdirSync(bin, { recursive: true });
  const gh = path.join(bin, 'gh');
  writeFileSync(
    gh,
    `#!/bin/sh\nprintf '%s|%s\\n' "$*" "$GH_PROMPT_DISABLED" >> ${JSON.stringify(log)}\n${body}\n`,
  );
  chmodSync(gh, 0o755);
}

function calls(log: string): string[] {
  return existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
}

/** What a PTY session runs the driver in: a home, a PATH and nothing else of the person's. */
interface Session {
  readonly configDir: string;
  readonly projectDir: string;
  readonly bin: string;
  readonly log: string;
  readonly env: Record<string, string>;
}

function session(options: { readonly gh?: string | false } = {}): Session {
  const root = dir('upwind-star-');
  const bin = path.join(root, 'bin');
  const log = path.join(root, 'gh.log');
  const projectDir = path.join(root, 'project');
  mkdirSync(projectDir);
  mkdirSync(bin);
  if (options.gh !== false) {
    fakeGh(bin, log, options.gh);
  }
  return {
    configDir: path.join(root, 'config', 'upwind'),
    projectDir,
    bin,
    log,
    env: {
      PATH: bin,
      HOME: path.join(root, 'home'),
      XDG_CONFIG_HOME: path.join(root, 'config'),
      GH_CONFIG_DIR: path.join(root, 'gh-config'),
      TERM: 'xterm',
    },
  };
}

/**
 * Run the driver under a PTY, type `typed` once the question shows, and give back what the terminal
 * showed and how the driver exited.
 */
const HARNESS = `
import json, os, pty, select, sys, time
argv = json.loads(sys.argv[1]); typed = sys.argv[2]
pid, fd = pty.fork()
if pid == 0:
    os.execv(argv[0], argv)
out = b''; sent = False; deadline = time.time() + 30
while time.time() < deadline:
    ready, _, _ = select.select([fd], [], [], 0.05)
    if ready:
        try:
            data = os.read(fd, 4096)
        except OSError:
            break
        if not data:
            break
        out += data
    if not sent and b'[y/N]' in out:
        sent = True
        if typed:
            time.sleep(0.1)
            os.write(fd, typed.encode())
_, status = os.waitpid(pid, 0)
sys.stdout.write(json.dumps({'out': out.decode('utf8', 'replace'), 'code': os.waitstatus_to_exitcode(status)}))
`;

function underPty(
  at: Session,
  typed: string,
  extra: {
    readonly answerMs?: number;
    readonly ghMs?: number;
    readonly env?: Record<string, string>;
  } = {},
): Promise<{ readonly out: string; readonly code: number }> {
  const env = {
    ...at.env,
    ...extra.env,
    STAR_DRIVER: JSON.stringify({
      configDir: at.configDir,
      projectDir: at.projectDir,
      answerMs: extra.answerMs,
      ghMs: extra.ghMs,
    }),
  } as unknown as NodeJS.ProcessEnv;
  return new Promise((resolve, reject) => {
    execFile(
      pythonPath(),
      ['-c', HARNESS, JSON.stringify([process.execPath, DRIVER]), typed],
      { env, encoding: 'utf8' },
      (error: ExecFileException | null, stdout: string) => {
        try {
          resolve(JSON.parse(stdout) as { out: string; code: number });
        } catch {
          reject(error ?? new Error(`the harness printed no result: ${stdout}`));
        }
      },
    );
  });
}

describe('whether the question is asked at all', () => {
  it('is asked after a new deployment live, at a terminal, with nothing saying not to', () => {
    expect(skipReason(LIVE, {}, TTY)).toBeUndefined();
  });

  it('is not asked after anything but a new deployment live, or of a run a person does not read', () => {
    const cases: [Partial<StarRun>, string][] = [
      [{ outcome: 'already-live' }, 'not-a-new-deployment'],
      [{ outcome: 'unconfirmed', exitCode: 3 }, 'not-a-new-deployment'],
      [{ outcome: 'not-switched', exitCode: 1 }, 'not-a-new-deployment'],
      [{ outcome: undefined }, 'not-a-new-deployment'],
      [{ exitCode: 1 }, 'not-a-new-deployment'],
      [{ json: true }, 'not-a-deploy-a-person-reads'],
      [{ dryRun: true }, 'not-a-deploy-a-person-reads'],
      [{ buildOnly: true }, 'not-a-deploy-a-person-reads'],
      // Older deployments not cleaned up, a project lock not let go: something to see to first.
      [{ warned: true }, 'warned'],
    ];

    expect(cases.map(([run]) => skipReason({ ...LIVE, ...run }, {}, TTY))).toStrictEqual(
      cases.map(([, reason]) => reason),
    );
  });

  it('hears of every warning the deploy gives, and passes each on as it was', () => {
    const passed: unknown[][] = [];
    const kept = console.warn;
    console.warn = (...args: unknown[]): void => {
      passed.push(args);
    };
    try {
      const quiet = watchWarnings();
      quiet.stop();
      const loud = watchWarnings();
      console.warn('upwind: could not release the project lock');
      loud.stop();

      expect([quiet.warned(), loud.warned()]).toStrictEqual([false, true]);
      expect(passed).toStrictEqual([['upwind: could not release the project lock']]);
    } finally {
      console.warn = kept;
    }
  });

  it('is not asked where any of stdin, stdout and stderr is not a terminal', () => {
    for (const stream of ['stdin', 'stdout', 'stderr'] as const) {
      expect(skipReason(LIVE, {}, { ...TTY, [stream]: { isTTY: false } })).toBe('not-interactive');
    }
  });

  it('is not asked in CI, of an agent, or where the environment says not to or names another GitHub', () => {
    const environments: [Environment, string][] = [
      [{ CI: 'true' }, 'ci'],
      [{ GITHUB_ACTIONS: 'true' }, 'ci'],
      [{ CLAUDECODE: '1' }, 'agent'],
      [{ AI_AGENT: 'something' }, 'agent'],
      [{ UPWIND_NO_STAR_PROMPT: '1' }, 'opted-out'],
      [{ GH_PROMPT_DISABLED: '1' }, 'gh-prompts-disabled'],
      [{ GH_TOKEN: 'x' }, 'token-in-environment'],
      [{ GITHUB_TOKEN: 'x' }, 'token-in-environment'],
      [{ GH_HOST: 'github.example.com' }, 'not-github-com'],
    ];

    expect(environments.map(([env]) => skipReason(LIVE, env, TTY))).toStrictEqual(
      environments.map(([, reason]) => reason),
    );
    expect(
      skipReason(LIVE, { GH_HOST: 'github.com', UPWIND_NO_STAR_PROMPT: '0' }, TTY),
    ).toBeUndefined();
  });
});

describe('the record that the question was shown', () => {
  it('is made once: a second run, here or in another project, asks nothing', () => {
    const at = path.join(dir('upwind-star-claim-'), 'upwind');

    expect([claimQuestion(at), claimQuestion(at)]).toStrictEqual([true, false]);
    expect(readFileSync(path.join(at, SHOWN_FILE), 'utf8')).toBe('');
  });

  it('is made by one of several runs at once, and only that one asks', async () => {
    const at = path.join(dir('upwind-star-race-'), 'upwind');
    const claim = `import { claimQuestion } from ${JSON.stringify(path.join(import.meta.dirname, '../../src/star.ts'))}; process.stdout.write(String(claimQuestion(${JSON.stringify(at)})));`;
    const runs = Array.from({ length: 8 }, () => {
      return new Promise<string>((resolve) => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', claim]);
        let out = '';
        child.stdout.on('data', (chunk: Buffer) => {
          out += chunk.toString('utf8');
        });
        child.on('close', () => {
          resolve(out);
        });
      });
    });

    expect((await Promise.all(runs)).filter((said) => said === 'true')).toHaveLength(1);
  });

  it('cannot be made where the directory cannot be, and then nothing is asked', () => {
    const blocked = path.join(dir('upwind-star-blocked-'), 'a-file');
    writeFileSync(blocked, '');

    expect(claimQuestion(path.join(blocked, 'upwind'))).toBe(false);
  });
});

describe('the gh that is run', () => {
  it('is never one of the project’s, nor one a relative entry of PATH names', () => {
    const root = dir('upwind-star-path-');
    const project = path.join(root, 'project');
    const own = path.join(project, 'node_modules', '.bin');
    const elsewhere = path.join(root, 'tools', 'bin');
    fakeGh(own, path.join(root, 'own.log'));
    fakeGh(path.join(project, 'bin'), path.join(root, 'project.log'));
    fakeGh(elsewhere, path.join(root, 'tools.log'));
    const env = { PATH: ['.', own, path.join(project, 'bin'), elsewhere].join(path.delimiter) };

    expect(findGh(env, project)).toBe(path.join(elsewhere, 'gh'));
    expect(findGh({ PATH: own }, project)).toBeUndefined();
  });

  it('is the project’s where it really is, though PATH reaches it through a link from outside', () => {
    const root = dir('upwind-star-link-');
    const project = path.join(root, 'project');
    const tools = path.join(project, 'tools');
    fakeGh(tools, path.join(root, 'tools.log'));
    // Outside the project by its spelling, the project's own by where it leads.
    const linked = path.join(root, 'linked-bin');
    symlinkSync(tools, linked, 'dir');

    expect(findGh({ PATH: linked }, project)).toBeUndefined();
  });

  it('takes a directory whose name begins with two dots as the project’s own', () => {
    const root = dir('upwind-star-dots-');
    const project = path.join(root, 'project');
    const dotted = path.join(project, '..tools');
    const outside = path.join(root, 'outside');
    fakeGh(dotted, path.join(root, 'dotted.log'));
    fakeGh(outside, path.join(root, 'outside.log'));

    expect(findGh({ PATH: dotted }, project)).toBeUndefined();
    expect(findGh({ PATH: [dotted, outside].join(path.delimiter) }, project)).toBe(
      path.join(outside, 'gh'),
    );
  });

  it('is run once with the fixed arguments, told not to prompt, and given five seconds at most', async () => {
    const at = session();

    await expect(runGh(path.join(at.bin, 'gh'), {})).resolves.toBe(true);
    expect(calls(at.log)).toStrictEqual([`${GH_ARGS.join(' ')}|1`]);

    const slow = session({ gh: 'sleep 5' });
    const started = Date.now();

    await expect(runGh(path.join(slow.bin, 'gh'), {}, 200)).resolves.toBe(false);
    expect(Date.now() - started).toBeLessThan(3000);
  });
});

describe('a run that may not ask', () => {
  it('makes no record and runs nothing where its terminals are not terminals', async () => {
    const at = session();
    const written: string[] = [];

    await offerStar({
      run: LIVE,
      env: at.env,
      terminals: {
        stdin: { isTTY: false },
        stdout: { isTTY: false },
        stderr: { isTTY: false },
        input: process.stdin,
        output: {
          write: (text: string) => {
            written.push(text);
          },
        } as unknown as NodeJS.WritableStream,
      },
      configDir: at.configDir,
      projectDir: at.projectDir,
    });

    expect({
      shown: existsSync(path.join(at.configDir, SHOWN_FILE)),
      gh: calls(at.log),
      written,
    }).toStrictEqual({
      shown: false,
      gh: [],
      written: [],
    });
  });
});

describe.skipIf(pythonPath() === '')('the question at a terminal', () => {
  it('runs gh once, after a y and Enter, and thanks; the run ends as it would have', async () => {
    const at = session();
    const { out, code } = await underPty(at, 'y\r');

    expect(out).toContain(STAR_QUESTION.trim());
    expect(out).toContain('Thanks for starring arkorlab/upwind.');
    expect(out).toContain('DRIVER-DONE');
    expect(code).toBe(0);
    expect(calls(at.log)).toStrictEqual([`${GH_ARGS.join(' ')}|1`]);
  });

  it('takes Y as y', async () => {
    const at = session();

    await expect(underPty(at, 'Y\r')).resolves.toMatchObject({ code: 0 });
    expect(calls(at.log)).toHaveLength(1);
  });

  it.each([
    ['Enter alone', '\r'],
    ['n', 'n\r'],
    ['N', 'N\r'],
    ['yes', 'yes\r'],
    ['a y with a space', ' y\r'],
    ['Ctrl+C', '\u{3}'],
    ['end of input', '\u{4}'],
  ])('runs nothing for %s, and ends as it would have', async (_, typed) => {
    const at = session();
    const { out, code } = await underPty(at, typed);

    expect({ code, done: out.includes('DRIVER-DONE'), gh: calls(at.log) }).toStrictEqual({
      code: 0,
      done: true,
      gh: [],
    });
  });

  it('runs nothing once the time to answer is up', async () => {
    const at = session();
    const { out, code } = await underPty(at, '', { answerMs: 300 });

    expect({ code, done: out.includes('DRIVER-DONE'), gh: calls(at.log) }).toStrictEqual({
      code: 0,
      done: true,
      gh: [],
    });
  });

  it('is asked once on a machine, whatever the project', async () => {
    const at = session();
    const first = await underPty(at, 'n\r');
    const again = await underPty({ ...at, projectDir: dir('upwind-star-other-') }, 'y\r');

    expect([first.out.includes('[y/N]'), again.out.includes('[y/N]')]).toStrictEqual([true, false]);
    expect(calls(at.log)).toStrictEqual([]);
  });

  it('is asked by one of two runs at once', async () => {
    const at = session();
    const [one, two] = await Promise.all([underPty(at, 'n\r'), underPty(at, 'n\r')]);

    expect([one, two].filter(({ out }) => out.includes('[y/N]'))).toHaveLength(1);
  });

  it('says once where to star it by hand when gh fails, times out or is not there, and retries nothing', async () => {
    const failing = session({ gh: 'exit 1' });
    const slow = session({ gh: 'sleep 5' });
    const missing = session({ gh: false });
    const results = [
      await underPty(failing, 'y\r'),
      await underPty(slow, 'y\r', { ghMs: 200 }),
      await underPty(missing, 'y\r'),
    ];

    for (const { out, code } of results) {
      expect(out.split(STAR_URL)).toHaveLength(2);
      expect(code).toBe(0);
    }

    expect([calls(failing.log), calls(slow.log)].map((made) => made.length)).toStrictEqual([1, 1]);
  });

  it('asks nothing, and runs nothing, in CI or where the environment holds a token', async () => {
    for (const env of [{ CI: '1' }, { GH_TOKEN: 'x' }, { UPWIND_NO_STAR_PROMPT: '1' }]) {
      const at = session();
      const { out } = await underPty(at, 'y\r', { answerMs: 300, env });

      expect({ asked: out.includes('[y/N]'), gh: calls(at.log) }).toStrictEqual({
        asked: false,
        gh: [],
      });
    }
  });
});
