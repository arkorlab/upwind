import { readlink, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import type { Answer } from './command-args.ts';

/**
 * That the directory a command was given is one, asked before the command does anything in it.
 *
 * No command asked, and each went on to say what it found missing instead, which was never the
 * directory. `upwind build` made the directory and left Next.js to say that it holds no `app` or
 * `pages`; with `--target=node` it failed with `spawn … ENOENT`, which reads as Node.js missing.
 * `upwind deploy` asked for `deploy.name`, `upwind preview` and `upwind start` said to build first,
 * `upwind dev` printed the address it serves at and then stopped, and `upwind migrate` reported the
 * versions of the directory above. So a directory misspelt is refused here, by the path it came to,
 * before anything is made there and before an account is looked for.
 */

/** What a command is asked: an answer about itself, or a run in a project's directory. */
export type ProjectRequest =
  | { readonly answer: Answer }
  | { readonly answer: undefined; readonly options: { readonly projectDir: string } };

function codeOf(error: unknown): unknown {
  return error instanceof Error && 'code' in error ? error.code : undefined;
}

/** Nothing where `projectDir` is a directory, or a link to one; what is wrong with it otherwise. */
async function refusal(projectDir: string): Promise<string | undefined> {
  try {
    const found = await stat(projectDir);
    return found.isDirectory() ? undefined : `${projectDir} is not a directory`;
  } catch (error) {
    const code = codeOf(error);
    // `ENOTDIR` is a file earlier in the path: nothing is at the path either way.
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return `there is no directory at ${projectDir}`;
    }
    return `the directory at ${projectDir} cannot be read: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/**
 * The request as it was read, where it asks for an answer or its directory is one. An answer is asked
 * of no project, so `upwind build no-such-directory --help` is still the help.
 */
export async function inItsDirectory<T extends ProjectRequest>(request: T): Promise<T> {
  if (request.answer !== undefined) {
    return request;
  }
  const wrong = await refusal(request.options.projectDir);
  if (wrong !== undefined) {
    throw new Error(wrong);
  }
  return request;
}

/**
 * How many links to nothing a path is read through, one leading to the next. Linux reads a path
 * through 40 links before it says `ELOOP`, so a path it found nothing at holds no more than these:
 * the count is here to end a walk through links that are changed while it reads them.
 */
const LINKS = 40;

/** What the link at `target` says; nothing where no link is there. */
async function ledFrom(target: string): Promise<string | undefined> {
  try {
    return await readlink(target);
  } catch {
    return undefined;
  }
}

/**
 * A path by the names the system has for it: as much of it as is there, read through its links, and
 * the rest as it was given. `/tmp/app` and `/private/tmp/app` are one place on macOS, whether or not
 * `app` is there yet.
 *
 * A link to nothing is read through as well, `links` times at most, and the path is nothing past
 * that. Where such a link leads is what has to be made for the path to be a directory, so
 * `upwind build linked` and a state kept in what `linked` leads to are one place too. Making a
 * directory is another matter: none is made through a link to nothing (`ENOENT`), which is what
 * `links` at 0 asks.
 */
async function asTheSystemNamesIt(target: string, links: number): Promise<string | undefined> {
  try {
    return await realpath(target);
  } catch {
    const parent = path.dirname(target);
    if (parent === target) {
      return target;
    }
    const within = await asTheSystemNamesIt(parent, links);
    if (within === undefined) {
      return undefined;
    }
    const led = await ledFrom(target);
    if (led === undefined) {
      return path.join(within, path.basename(target));
    }
    if (links === 0) {
      return undefined;
    }
    // Put after the directory the link is in, and not made one path of with it (`path.resolve`): the
    // system reads a `..` in what a link says after any link before it, and so does this.
    return asTheSystemNamesIt(path.isAbsolute(led) ? led : `${within}${path.sep}${led}`, links - 1);
  }
}

/** Whether nothing is at `projectDir`, so that making a directory beneath it would make it too. */
async function nothingAt(projectDir: string): Promise<boolean> {
  try {
    await stat(projectDir);
    return false;
  } catch (error) {
    // `ENOTDIR` and `ELOOP` are a file or a link to itself on the way: nothing is made past either.
    return codeOf(error) === 'ENOENT';
  }
}

/**
 * Whether making `kept`, a directory this run keeps something of its own in, would make the
 * directory a command was given: nothing is at `projectDir`, and `kept` is that path or beneath it.
 *
 * Telemetry starts before a command reads its arguments, and makes the directory its state is kept
 * in. With `UPWIND_TELEMETRY_CONFIG_DIR=app/.telemetry`, or a home that is the project's directory,
 * starting it made `app`: the look above then found a directory, and `upwind build app` went on to
 * Next.js saying that it holds no `app` or `pages`, in a directory only this run had put there. So a
 * run this holds for starts no telemetry (`startRun`) and is refused having made nothing. Every
 * other refused run is counted as it was, in the state telemetry keeps for itself: one refused for a
 * file where a directory was asked is among them, since nothing is made beneath a file.
 */
export async function wouldMake(kept: string, projectDir: string | undefined): Promise<boolean> {
  if (projectDir === undefined || !(await nothingAt(projectDir))) {
    return false;
  }
  const [project, made] = await Promise.all([
    asTheSystemNamesIt(projectDir, LINKS),
    // As telemetry names it: it joins its file's name onto this (`statePath`), which reads a `..`
    // as it is written, before any link. A command's directory comes here read the same way.
    asTheSystemNamesIt(path.resolve(kept), 0),
  ]);
  if (project === undefined || made === undefined) {
    return false;
  }
  // Loaded on the way to a refusal only: it is what `upwind try` asks of the links in its copy.
  const { isInside } = await import('./try/source.ts');
  return isInside(path.relative(project, made));
}
