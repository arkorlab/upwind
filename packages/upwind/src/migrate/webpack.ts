/**
 * Which bundler the app is built with, as its build script says it. Turbopack is Next.js's default,
 * so webpack is the one that is ever named: by `--webpack`, of `next build`, and of `upwind build`,
 * which passes it on (`build/args.ts`).
 */

/** What makes a build webpack's. */
export const WEBPACK_FLAG = '--webpack';

/** `next` or `upwind` as a script runs it: by its name, or by a path to it. */
const BUILDER = /(?:^|[/\\])(?:next|upwind)$/u;

/**
 * Read the literal words of simple package scripts without running them. A quoted flag is still a
 * flag, and a quoted directory can contain spaces and command separators. Drop a continued newline
 * before reading words. Leave scripts with unfinished quotes or mixed quoting to the person.
 */
export function scriptCommands(script: string): string[][] {
  const source = script.replaceAll(/\\\r?\n/gu, '').trim();
  const parts = /[ \t]+|[&;|\r\n]+|'([^']*)'|"([^"]*)"|[^\s&;|'"]+/guy;
  const commands: string[][] = [];
  let words: string[] = [];
  let end = 0;
  let separated = true;
  for (const [part, single, double] of source.matchAll(parts)) {
    end += part.length;
    if (/^[&;|\r\n]/u.test(part)) {
      commands.push(words);
      words = [];
    } else if (!/^[ \t]/u.test(part)) {
      if (!separated) {
        return [];
      }
      words.push(single ?? double ?? part);
      separated = false;
      continue;
    }
    separated = true;
  }
  return end === source.length ? [...commands, words] : [];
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
    return build !== -1 && words.includes(WEBPACK_FLAG, build + 2);
  });
}
