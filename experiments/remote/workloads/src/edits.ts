/** Makes an edit in a worktree, as an editor or an agent saves one. */
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import type { Step } from './workload.ts';

/** `atomic` writes beside the file and renames over it, as many editors and agents do. */
export type SaveMode = 'in-place' | 'atomic';

export function spliced(text: string, step: Extract<Step, { do: 'splice' }>): string {
  const at = text.indexOf(step.after);
  if (at === -1) throw new Error(`${step.file} does not hold ${JSON.stringify(step.after)}`);
  const from = at + step.after.length;
  const to = text.indexOf(step.before, from);
  if (to === -1) {
    throw new Error(`${step.file} has no ${JSON.stringify(step.before)} after ${step.after}`);
  }
  return text.slice(0, from) + step.text + text.slice(to);
}

function save(file: string, text: string, mode: SaveMode): void {
  mkdirSync(path.dirname(file), { recursive: true });
  if (mode === 'in-place') {
    writeFileSync(file, text);
    return;
  }
  const beside = path.join(path.dirname(file), `.${path.basename(file)}.saving`);
  const descriptor = openSync(beside, 'w');
  writeFileSync(descriptor, text);
  fsyncSync(descriptor);
  closeSync(descriptor);
  renameSync(beside, file);
}

/** A path of the worktree, and an error for a workload whose edit would leave it. */
function inside(root: string, file: string): string {
  const resolved = path.resolve(root, file);
  if (!resolved.startsWith(path.resolve(root) + path.sep)) {
    throw new Error(`an edit names a file outside of its worktree: ${file}`);
  }
  return resolved;
}

export interface Applied {
  readonly files: readonly string[];
  readonly bytes: number;
}

export function applySteps(root: string, steps: readonly Step[], mode: SaveMode): Applied {
  const files: string[] = [];
  let bytes = 0;
  for (const step of steps) {
    const file = inside(root, step.file);
    files.push(step.file);
    if (step.do === 'remove') {
      if (!existsSync(file)) throw new Error(`nothing to remove at ${step.file}`);
      rmSync(file);
    } else if (step.do === 'move') {
      const to = inside(root, step.to);
      mkdirSync(path.dirname(to), { recursive: true });
      renameSync(file, to);
      files.push(step.to);
    } else {
      const text = step.do === 'write' ? step.text : spliced(readFileSync(file, 'utf8'), step);
      save(file, text, mode);
      bytes += Buffer.byteLength(text);
    }
  }
  return { files, bytes };
}
