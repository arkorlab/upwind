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
function descriptor(part: string, next: string | undefined): boolean {
  return (next === '>' || next === '<') && /^\d+$/u.test(part);
}

/** The matching quote or parenthesis, including those nested inside a substitution. */
function delimiter(part: string, closing: string[]): void {
  const end = closing.at(-1);
  if (part === end) closing.pop();
  else if (part === '$(' || (part === '(' && end === ')')) closing.push(')');
  else if (part === '`' || (part === '"' && end === ')')) closing.push(part);
}

/**
 * A command substitution is part of an argument. Its own separators and flags say nothing about
 * the surrounding build. Keep its place without evaluating it or guessing the directory it names.
 */
function outsideSubstitutions(source: string): string {
  // An unmatched delimiter in a comment cannot open a substitution. Keep hashes inside quoted
  // paths and in the middle of words, where they don't start a shell comment.
  const script = source.replaceAll(/\\.|'[^']*'|"(?:\\.|[^"\\])*"|(?<![^\s&;|()<>])#.*/gu, (part) =>
    part.startsWith('#') ? '' : part,
  );
  const closing: string[] = [];
  let words = '';
  let start = 0;
  for (const match of script.matchAll(/\\.|'[^']*'|\$\(|["()`]/gu)) {
    const outside = closing.length === 0;
    delimiter(match[0], closing);
    if (outside && closing.length > 0) {
      words += `${script.slice(start, match.index)}argument`;
    } else if (!outside && closing.length === 0) {
      start = match.index + 1;
    }
  }
  return closing.length === 0 ? words + script.slice(start) : '';
}

interface ScriptWord {
  readonly value: string;
  /** Where the value begins, inside any quotes, in the joined command. */
  readonly start: number;
}

function argument(part: string, value: string, end: number): ScriptWord {
  const unquoted = part === value;
  return { value, start: end - value.length - (unquoted ? 0 : 1) };
}

export function joinedScript(script: string): string {
  return script.replaceAll(/\\\r?\n/gu, '').trim();
}

/**
 * Read the literal words of simple package scripts without running them. A quoted flag is still a
 * flag, and a quoted directory can contain spaces and command separators. Leave scripts with
 * unfinished quotes or mixed quoting to the person.
 */
export function scriptCommands(source: string): ScriptWord[][] {
  const parts = /#.*|'([^']*)'|"([^"]*)"|[^\s&;|()<>'"]+|[<>&]+|[\s;|()]/gu;
  const commands: ScriptWord[][] = [];
  let words: ScriptWord[] = [];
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
    } else if (!/^[ \t#]/u.test(part) && !descriptor(part, source[end])) {
      if (!separated) {
        return [];
      }
      if (!redirect) {
        words.push(argument(part, single ?? double ?? part, end));
      }
      redirect = false;
      separated = false;
      continue;
    }
    separated = true;
  }
  return !redirect && end === source.length ? [...commands, words] : [];
}

/**
 * Whether the build script builds with webpack: the flag after `next build` or `upwind build`, in
 * the same command of the script. The checks a migration ends with, and the build `upwind try`
 * runs, are then webpack's too: a build by the other bundler says nothing of this app, and Next.js
 * stops a Turbopack build of a `next.config` with a `webpack` function.
 */
export function buildsWithWebpack(script = ''): boolean {
  return scriptCommands(joinedScript(outsideSubstitutions(script))).some((command) => {
    const words = command.map((word) => word.value);
    const build = words.findIndex((word, at) => BUILDER.test(word) && words[at + 1] === 'build');
    if (build === -1) {
      return false;
    }
    const options = words.indexOf('--', build + 2);
    const flag = words.indexOf(WEBPACK_FLAG, build + 2);
    return flag !== -1 && (options === -1 || flag < options);
  });
}
