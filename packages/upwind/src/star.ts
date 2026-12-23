import { execFile } from 'node:child_process';
import {
  accessSync,
  constants,
  mkdirSync,
  openSync,
  closeSync,
  realpathSync,
  statSync,
} from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

import { agentOf, ciOf } from '@stayingupwind/telemetry';

/**
 * After a deploy that put a new deployment live, a person at a terminal is asked — once, ever, on
 * this machine — whether to star the repository on GitHub with the `gh` they are signed in to:
 *
 *     Star arkorlab/upwind on GitHub using your current gh account? [y/N]
 *
 * Nothing about it may cost the deploy anything. It is asked only after the deploy has finished —
 * live, confirmed, cleaned up, its lock let go, its result and URL printed, its exit code set — and
 * only where a person is plainly there to answer: stdin, stdout and stderr all a terminal, no CI, no
 * coding agent, no `--json`, and none of the ways a developer says "don't ask" or "not my GitHub"
 * (`skipReason`). It is asked at most once per user of this machine, across projects and versions:
 * before it is asked, an empty file is made in upwind's configuration directory, exclusively, and a
 * run that finds it there — or cannot make it — asks nothing. The file records that the question was
 * shown, and nothing else: not the answer, not the account.
 *
 * Only `y` or `Y` and Enter is a yes. Enter alone, `n`, anything else, end of input, Ctrl+C and 15
 * seconds of silence are each a no, the terminal is given back as it was, and nothing is asked again.
 * On a yes, and only then, `gh` is run once — never before: no `gh auth status`, no check whether the
 * repository is starred already, which is why someone who starred it may be asked once all the same:
 *
 *     gh api -X PUT /user/starred/arkorlab/upwind --hostname github.com
 *
 * with fixed arguments and no shell, from a `gh` found on PATH outside the project — never a
 * `node_modules/.bin/gh` or a relative entry — told not to prompt or announce updates, and given five
 * seconds. A failure of any kind — no `gh`, not signed in, a token without the scope, the time up —
 * is answered once with the repository's address to star it by hand, and never retried.
 *
 * None of it reaches telemetry or an error report: the run's telemetry is completed before the
 * question (`cli.ts`), and nothing here throws.
 */

export const STAR_REPOSITORY = 'arkorlab/upwind';
export const STAR_URL = 'https://github.com/arkorlab/upwind';
export const STAR_QUESTION = 'Star arkorlab/upwind on GitHub using your current gh account? [y/N] ';
/** The file that says the question was shown on this machine; empty. */
export const SHOWN_FILE = 'star-prompt-shown';
/** What `gh` is run with: fixed, and the whole of it. */
export const GH_ARGS: readonly string[] = [
  'api',
  '-X',
  'PUT',
  `/user/starred/${STAR_REPOSITORY}`,
  '--hostname',
  'github.com',
];

const ANSWER_MS = 15_000;
const GH_MS = 5000;
/** The configuration directory and the record in it are the user's alone. */
const PRIVATE_DIR = 0o700;
const PRIVATE_FILE = 0o600;

/** What a run that may ask has to say about itself. */
export interface StarRun {
  /** What the deploy came to: only a new deployment live is asked after. */
  readonly outcome: string | undefined;
  readonly exitCode: number;
  readonly json: boolean;
  readonly dryRun: boolean;
  readonly buildOnly: boolean;
  /**
   * Whether the deploy warned of anything — older deployments not cleaned up, a project lock not
   * released among them: something to see to, which a question about a star would only crowd out.
   */
  readonly warned: boolean;
}

/**
 * Whether anything was warned of from now until `stop`: `console.warn`, which every warning of a
 * deploy goes through, watched and passed on unchanged.
 */
export function watchWarnings(): { readonly warned: () => boolean; readonly stop: () => void } {
  const kept = console.warn;
  let warned = false;
  console.warn = (...args: unknown[]): void => {
    warned = true;
    kept(...args);
  };
  return {
    warned: () => warned,
    stop: () => {
      console.warn = kept;
    },
  };
}

export interface Terminals {
  readonly stdin: { readonly isTTY?: boolean };
  readonly stdout: { readonly isTTY?: boolean };
  readonly stderr: { readonly isTTY?: boolean };
}

/** An environment as this reads it: its variables, by name. */
export type Environment = Readonly<Record<string, string | undefined>>;

function set(env: Environment, name: string): boolean {
  return (env[name] ?? '') !== '';
}

/** Why the run itself is not one to ask after: what it came to, and how it was run. */
function runSkip(run: StarRun): string | undefined {
  if (run.outcome !== 'live' || run.exitCode !== 0) {
    return 'not-a-new-deployment';
  }
  if (run.warned) {
    return 'warned';
  }
  return run.json || run.dryRun || run.buildOnly ? 'not-a-deploy-a-person-reads' : undefined;
}

/** Why the question is not asked; nothing where it may be. A word of this file's own, for a test. */
export function skipReason(
  run: StarRun,
  env: Environment,
  terminals: Terminals,
): string | undefined {
  const ofRun = runSkip(run);
  if (ofRun !== undefined) {
    return ofRun;
  }
  if (
    terminals.stdin.isTTY !== true ||
    terminals.stdout.isTTY !== true ||
    terminals.stderr.isTTY !== true
  ) {
    return 'not-interactive';
  }
  if (ciOf(env as NodeJS.ProcessEnv).isCi) {
    return 'ci';
  }
  if (agentOf(env as NodeJS.ProcessEnv) !== undefined) {
    return 'agent';
  }
  const optedOut = env['UPWIND_NO_STAR_PROMPT'];
  if (optedOut !== undefined && optedOut !== '' && optedOut !== '0' && optedOut !== 'false') {
    return 'opted-out';
  }
  if (set(env, 'GH_PROMPT_DISABLED')) {
    return 'gh-prompts-disabled';
  }
  if (
    ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'].some((name) =>
      set(env, name),
    )
  ) {
    return 'token-in-environment';
  }
  const host = env['GH_HOST'];
  if (host !== undefined && host !== '' && host.toLowerCase() !== 'github.com') {
    return 'not-github-com';
  }
  return undefined;
}

/**
 * Whether this run may ask: it made the file that says the question was shown, and nothing else had
 * made it. Where the file is there, or cannot be made, the answer is no.
 */
export function claimQuestion(configDir: string): boolean {
  try {
    mkdirSync(configDir, { recursive: true, mode: PRIVATE_DIR });
    // `wx`: made here, or not at all — of two runs at once, one makes it, and only that one asks.
    closeSync(openSync(path.join(configDir, SHOWN_FILE), 'wx', PRIVATE_FILE));
    return true;
  } catch {
    return false;
  }
}

/** Whether `inner` is `outer` or under it: `..tools` beside nothing is under, `../tools` is not. */
function within(inner: string, outer: string): boolean {
  const relative = path.relative(outer, inner);
  const up = relative === '..' || relative.startsWith(`..${path.sep}`);
  return !up && !path.isAbsolute(relative);
}

/** Where a path really is, its links followed; as written where it cannot be followed. */
function real(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
}

/** Whether a directory of PATH is the project's own, or one no shell could name absolutely. */
function untrusted(dir: string, projectDir: string): boolean {
  if (dir === '' || !path.isAbsolute(dir)) {
    return true;
  }
  if (dir.split(path.sep).includes('node_modules')) {
    return true;
  }
  return within(dir, projectDir);
}

/**
 * Whether the `gh` found is the project's after all: reached through a link from outside it, or a
 * link to it. Where it really is decides, as where it would run from does.
 */
function insideProject(candidate: string, projectDir: string): boolean {
  const target = real(candidate);
  return target.split(path.sep).includes('node_modules') || within(target, real(projectDir));
}

/**
 * The `gh` on PATH, outside the project: never one a package installed under `node_modules`, nor
 * one a relative entry names — which a package manager's script puts first on PATH.
 */
export function findGh(env: Environment, projectDir: string): string | undefined {
  const names = [process.platform === 'win32' ? 'gh.exe' : 'gh'];
  const dirs = (env['PATH'] ?? '').split(path.delimiter);
  const project = path.resolve(projectDir);
  for (const dir of dirs) {
    if (untrusted(dir, project)) {
      continue;
    }
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        accessSync(candidate, constants.X_OK);
        if (statSync(candidate).isFile() && !insideProject(candidate, project)) {
          return candidate;
        }
      } catch {
        // Not here.
      }
    }
  }
  return undefined;
}

/** How `gh` is run: no prompt, no update notice, no colour or spinner. */
function ghEnvironment(env: Environment): NodeJS.ProcessEnv {
  return {
    ...(env as NodeJS.ProcessEnv),
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    GH_NO_EXTENSION_UPDATE_NOTIFIER: '1',
    GH_SPINNER_DISABLED: '1',
    NO_COLOR: '1',
  };
}

/** Run `gh` once with the fixed arguments; whether it starred. */
export function runGh(gh: string, env: Environment, timeoutMs = GH_MS): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      execFile(
        gh,
        [...GH_ARGS],
        { env: ghEnvironment(env), timeout: timeoutMs, killSignal: 'SIGKILL', windowsHide: true },
        (error) => {
          resolve(error === null);
        },
      ).stdin?.end();
    } catch {
      resolve(false);
    }
  });
}

export interface QuestionIo {
  readonly input: NodeJS.ReadableStream & {
    readonly isTTY?: boolean;
    setRawMode?: (raw: boolean) => unknown;
  };
  readonly output: NodeJS.WritableStream;
}

/**
 * Ask once, and give back what was typed before Enter; nothing for end of input, Ctrl+C or the time
 * running out. The terminal is given back as it was, and nothing of the question is left listening.
 */
export function askOnce(io: QuestionIo, timeoutMs = ANSWER_MS): Promise<string | undefined> {
  return new Promise((resolve) => {
    const reader = createInterface({
      input: io.input,
      output: io.output,
      terminal: io.input.isTTY === true,
    });
    const state: { done: boolean; timer?: NodeJS.Timeout } = { done: false };
    const finish = (answer: string | undefined): void => {
      if (state.done) {
        return;
      }
      state.done = true;
      clearTimeout(state.timer);
      reader.removeAllListeners();
      reader.close();
      if (io.input.isTTY === true) {
        io.input.setRawMode?.(false);
      }
      io.input.pause();
      if (answer === undefined) {
        io.output.write('\n');
      }
      resolve(answer);
    };
    state.timer = setTimeout(() => {
      finish(undefined);
    }, timeoutMs);
    reader.on('SIGINT', () => {
      finish(undefined);
    });
    reader.on('close', () => {
      finish(undefined);
    });
    reader.question(STAR_QUESTION, (answer) => {
      finish(answer);
    });
  });
}

export interface OfferInput {
  readonly run: StarRun;
  readonly env: Environment;
  readonly terminals: QuestionIo & Terminals;
  readonly configDir: string;
  readonly projectDir: string;
  readonly answerMs?: number | undefined;
  readonly ghMs?: number | undefined;
  /** Where a line of this feature's own is printed. */
  readonly say?: ((line: string) => void) | undefined;
  /** Called once it is settled the question will be asked, and before it is: where the run's telemetry is completed. */
  readonly beforeAsking?: (() => void) | undefined;
}

/**
 * Ask, where a run may, and star on a yes. Never throws, and changes nothing of the run it follows:
 * its exit code is set before this is called, and stays as it was.
 */
export async function offerStar(input: OfferInput): Promise<void> {
  const say =
    input.say ??
    ((line: string): void => {
      input.terminals.output.write(`${line}\n`);
    });
  try {
    if (skipReason(input.run, input.env, input.terminals) !== undefined) {
      return;
    }
    if (!claimQuestion(input.configDir)) {
      return;
    }
    input.beforeAsking?.();
    const answer = await askOnce(input.terminals, input.answerMs);
    if (answer !== 'y' && answer !== 'Y') {
      return;
    }
    const gh = findGh(input.env, input.projectDir);
    const starred = gh !== undefined && (await runGh(gh, input.env, input.ghMs));
    say(
      starred
        ? 'Thanks for starring arkorlab/upwind.'
        : `upwind: gh could not star it; you can star it at ${STAR_URL}`,
    );
  } catch {
    // A question is never worth a failed deploy.
  }
}
