import { type ChildProcess, execFileSync, spawn } from 'node:child_process';

/** Never sent, whatever `.gitignore` says. Dependencies and builds are made where they are used. */
const NEVER = new Set([
  'node_modules',
  '.next',
  '.git',
  '.turbo',
  '.vercel',
  '.upwind',
  '.DS_Store',
]);

/** Looks like a secret. These are left out even when they are committed; `--include` sends one anyway. */
const SECRET = [
  /^\.env(\..+)?$/,
  /\.(pem|key|p12|pfx|jks|keystore)$/,
  /^id_(rsa|dsa|ecdsa|ed25519)/,
  /^\.netrc$/,
  /^\.npmrc$/,
  /^credentials(\.json)?$/,
  /^service-account.*\.json$/,
];
const NOT_SECRET = /^\.env\.(example|sample|template)$/;

export class Ignore {
  readonly #root: string;
  readonly #include: Set<string>;
  readonly #git: boolean;
  #checker: ChildProcess | undefined;
  #buffer = '';
  #waiting: ((ignored: boolean) => void)[] = [];
  /** Paths held back because they look like secrets, for the person to see. */
  readonly withheld = new Set<string>();

  constructor(root: string, git: boolean, include: string[]) {
    this.#root = root;
    this.#git = git;
    this.#include = new Set(include);
  }

  never(path: string): boolean {
    if (this.#include.has(path)) return false;
    const names = path.split('/');
    if (names.some((name) => NEVER.has(name))) return true;
    const name = names.at(-1)!;
    // An `.npmrc` may hold a token or may only name a registry. The person decides, with `--include`.
    if (SECRET.some((pattern) => pattern.test(name)) && !NOT_SECRET.test(name)) {
      this.withheld.add(path);
      return true;
    }
    return false;
  }

  /** Every file of the tree that is sent, by git's own rules when there is a repository. */
  list(walk: () => string[]): string[] {
    const paths = this.#git
      ? execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
          cwd: this.#root,
          maxBuffer: 1 << 30,
          encoding: 'utf8',
        }).split('\0')
      : walk();
    return [...new Set([...paths, ...this.#include])].filter(
      (path) => path !== '' && !this.never(path),
    );
  }

  /**
   * Asks git about one new path. One `git check-ignore` stays open for all of them: starting a process
   * for each would cost more than sending the file.
   */
  ignored(path: string): Promise<boolean> {
    if (this.never(path)) return Promise.resolve(true);
    if (!this.#git || this.#include.has(path)) return Promise.resolve(false);
    if (!this.#checker) {
      const checker = spawn('git', ['check-ignore', '--stdin', '-z', '-v', '-n'], {
        cwd: this.#root,
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      this.#checker = checker;
      checker.stdin!.on('error', () => {});
      checker.stdout!.setEncoding('utf8').on('data', (text: string) => {
        this.#buffer += text;
        // Four fields for each path: the file, line and text of the rule that matched, and the path.
        for (;;) {
          const fields = this.#buffer.split('\0', 4);
          if (fields.length < 4 || this.#buffer.split('\0').length < 5) return;
          this.#buffer = this.#buffer.slice(fields.join('\0').length + 1);
          const rule = fields[2]!;
          this.#waiting.shift()?.(rule !== '' && !rule.startsWith('!'));
        }
      });
      checker.on('exit', () => {
        for (const answer of this.#waiting.splice(0)) answer(false);
      });
    }
    return new Promise((answer) => {
      this.#waiting.push(answer);
      this.#checker!.stdin!.write(`${path}\0`);
    });
  }

  /** git reads its rules once, so a changed `.gitignore` needs a new process. */
  reset() {
    this.#checker?.kill();
    this.#checker = undefined;
    this.#buffer = '';
  }
}
