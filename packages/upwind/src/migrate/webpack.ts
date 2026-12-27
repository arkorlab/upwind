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
 * Whether the build script builds with webpack: the flag after `next build` or `upwind build`, in
 * the same command of the script. The checks a migration ends with, and the build `upwind try`
 * runs, are then webpack's too: a build by the other bundler says nothing of this app, and Next.js
 * stops a Turbopack build of a `next.config` with a `webpack` function.
 */
export function buildsWithWebpack(script = ''): boolean {
  return script.split(/[&;|]+/u).some((command) => {
    const words = command.trim().split(/\s+/u);
    const build = words.findIndex((word, at) => BUILDER.test(word) && words[at + 1] === 'build');
    return build !== -1 && words.includes(WEBPACK_FLAG, build + 2);
  });
}
