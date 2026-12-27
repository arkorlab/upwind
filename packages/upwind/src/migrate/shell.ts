import path from 'node:path';

/** How a command upwind prints for someone else to run names a directory, whatever it is called. */

/** What stands for a path that no quoting makes safe in both of Windows' shells. */
const PLACEHOLDER = '"<path to the app>"';

/**
 * A path as one word of a shell's command, with nothing in it a shell would run or expand: a folder
 * may be called `$(id)`, and a command upwind prints is run as it is printed. In single quotes for a
 * POSIX shell. cmd takes none, so on Windows in double quotes, within which cmd still expands
 * `%name%` and PowerShell `$name` and a backtick, and which PowerShell ends at a curly quote as well:
 * a path with anything but what is known to be plain there is left to the person.
 */
export function shellPath(at: string, platform: NodeJS.Platform = process.platform): string {
  // A path that begins with a dash is an option to whatever reads it.
  const named = at.startsWith('-') ? `./${at}` : at;
  if (platform !== 'win32') {
    const quoted = named.replaceAll("'", String.raw`'\''`);
    return /^[\w./@-]+$/u.test(named) ? named : `'${quoted}'`;
  }
  if (/^[\w./\\-]+$/u.test(named)) {
    return named;
  }
  return /^[\p{L}\p{M}\p{N} \w./\\:@()[\]{}+,=&~#;'-]+$/u.test(named) ? `"${named}"` : PLACEHOLDER;
}

/** A directory as a command names it from where the person is. */
export function fromHere(dir: string): string {
  return shellPath(path.relative(process.cwd(), dir) || '.');
}

/**
 * The command that goes into a directory from where the person is; none where they are in it. One on
 * another of Windows' drives has no relative path, and cmd's `cd` does not change drives: `pushd`
 * does, there and in PowerShell.
 */
export function goInto(dir: string): string | undefined {
  const at = path.relative(process.cwd(), dir);
  const go = path.isAbsolute(at) ? 'pushd' : 'cd';
  return at === '' ? undefined : `${go} ${shellPath(at)}`;
}
