/**
 * Which bundler the app is built with, as its build script says it. Turbopack is Next.js's default,
 * so webpack is the one that is ever named: by `--webpack`, of `next build`, and of `upwind build`,
 * which passes it on (`build/args.ts`).
 */

/** What makes a build webpack's. */
export const WEBPACK_FLAG = '--webpack';

/** `next` or `upwind` as a script runs it: by its name, or by a path to it. */
const BUILDER = /(?:^|[/\\])(?:next|upwind)$/u;

/** An unquoted descriptor immediately before a redirection, as in `2>>log`. */
function descriptor(part: string, next: string): boolean {
  return (next === '>' || next === '<') && /^\d+$/u.test(part);
}

/**
 * Read the literal words of simple package scripts without running them. A quoted flag is still a
 * flag, and a quoted directory can contain spaces and command separators. Drop a continued newline
 * before reading words. Leave scripts with unfinished quotes or mixed quoting to the person.
 */
export function scriptCommands(script: string): string[][] {
  const source = script.replaceAll(/\\\r?\n/gu, '').trim();
  const parts = /[ \t]+|#[^\r\n]*|[<>&]+|[;|()\r\n]+|'([^']*)'|"([^"]*)"|[^\s&;|()<>'"]+/gu;
  const commands: string[][] = [];
  let words: string[] = [];
  let end = 0;
  let separated = true;
  let redirect = false;
  for (const [part, single, double] of source.matchAll(parts)) {
    end += part.length;
    if (/^&?[<>]/u.test(part)) {
      // The shell consumes the next word even where it touches the operator: `>build.log`.
      redirect = true;
    } else if (/^[&;|()\r\n]/u.test(part)) {
      commands.push(words);
      words = [];
      redirect = false;
    } else if (!/^[ \t#]/u.test(part) && !descriptor(part, source.charAt(end))) {
      if (!separated) {
        return [];
      }
      if (!redirect) {
        words.push(single ?? double ?? part);
      }
      redirect = false;
      separated = false;
      continue;
    }
    separated = true;
  }
  return end === source.length && !redirect ? [...commands, words] : [];
}

/**
 * Whether the build script builds with webpack: the flag after `next build` or `upwind build`, in
 * the same command of the script. The checks a migration ends with, and the build `upwind try`
 * runs, are then webpack's too: a build by the other bundler says nothing of this app, and Next.js
 * stops a Turbopack build of a `next.config` with a `webpack` function.
 */
export function buildsWithWebpack(script = ''): boolean {
  return scriptCommands(script).some((words) => {
    const build = words.findIndex((word, at) => BUILDER.test(word) && words[at + 1] === 'build');
    if (build === -1) {
      return false;
    }
    const options = words.indexOf('--', build + 2);
    const flag = words.indexOf(WEBPACK_FLAG, build + 2);
    return flag !== -1 && (options === -1 || flag < options);
  });
}
