import { realpath, stat } from 'node:fs/promises';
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
 * A path by the names the system has for it: as much of it as is there, read through its links, and
 * the rest as it was given. `/tmp/app` and `/private/tmp/app` are one place on macOS, whether or not
 * `app` is there yet.
 */
async function asTheSystemNamesIt(target: string): Promise<string> {
  try {
    return await realpath(target);
  } catch {
    const parent = path.dirname(target);
    return parent === target
      ? target
      : path.join(await asTheSystemNamesIt(parent), path.basename(target));
  }
}

/**
 * Whether making `kept`, a directory this run keeps something of its own in, would make the
 * directory a command was given: `projectDir` is not one, and `kept` is that path or beneath it.
 *
 * Telemetry starts before a command reads its arguments, and makes the directory its state is kept
 * in. With `UPWIND_TELEMETRY_CONFIG_DIR=app/.telemetry`, or a home that is the project's directory,
 * starting it made `app`: the look above then found a directory, and `upwind build app` went on to
 * Next.js saying that it holds no `app` or `pages`, in a directory only this run had put there. So a
 * run this holds for starts no telemetry (`startRun`) and is refused having made nothing. Every
 * other refused run is counted as it was, in the state telemetry keeps for itself.
 */
export async function wouldMake(kept: string, projectDir: string | undefined): Promise<boolean> {
  if (projectDir === undefined || (await refusal(projectDir)) === undefined) {
    return false;
  }
  const [project, made] = await Promise.all([
    asTheSystemNamesIt(projectDir),
    asTheSystemNamesIt(kept),
  ]);
  // Loaded on the way to a refusal only: it is what `upwind try` asks of the links in its copy.
  const { isInside } = await import('./try/source.ts');
  return isInside(path.relative(project, made));
}
