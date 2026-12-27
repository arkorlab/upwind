import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * The directories Upwind keeps in a project, `.arkor/` for the bundle a build writes and `.upwind/`
 * for this machine's local storage, each with a `.gitignore` of its own that leaves out all it holds.
 *
 * Git is the least of it. Tailwind CSS looks for class names in every file of a project that Git
 * would not leave out. In a project that listed neither directory, each build read the bundle of the
 * one before it, which is megabytes, and put words of it into the stylesheet: classes that no page
 * uses, and that the first build did not have. Under `upwind dev`, a value written to the local KV
 * or R2 was a source that had changed: its words became classes too, and each open page was sent
 * the stylesheet again. ripgrep, which editors and coding agents search with, goes by these files
 * as well.
 */
const OWN_DIRECTORIES = ['.arkor', '.upwind'];

const LEAVE_ALL_OUT = `# Written by Upwind. Nothing in this directory is part of the project's source.
*
`;

/** Has Git, and what goes by it, leave out all that is in a directory, where there is one. */
async function leaveOut(directory: string): Promise<void> {
  try {
    // One that is there stays: to write it again is a change to all that watches the project.
    await writeFile(path.join(directory, '.gitignore'), LEAVE_ALL_OUT, { flag: 'wx' });
  } catch {
    // It is there, the directory is not, or nothing can be written to it: the build goes on.
  }
}

/** The same for each directory of Upwind's that there is, for before the app is compiled. */
export async function leaveOwnDirectoriesOut(projectDir: string): Promise<void> {
  await Promise.all(OWN_DIRECTORIES.map(async (name) => leaveOut(path.join(projectDir, name))));
}

/** The build's own directory, emptied: what this build writes is all that is ever in it. */
export async function emptied(directory: string): Promise<string> {
  await rm(directory, { recursive: true, force: true });
  await mkdir(directory, { recursive: true });
  await leaveOut(directory);
  return directory;
}
