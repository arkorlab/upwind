import type { Dirent } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

import { compareCodeUnits } from '@stayingupwind/core/util';

import { PASSED_OVER } from './apps.ts';
import { readText } from './files.ts';

const SOURCE_FILE = /\.[cm]?[jt]sx?$/u;
/** How much of an app's source is looked through. */
const MAX_SOURCE_FILES = 5000;

/** The app's own source files that hold `text`, relative to the project. */
export async function sourceFilesWith(projectDir: string, text: string): Promise<string[]> {
  const found: string[] = [];
  let read = 0;
  const visit = async (dir: string): Promise<void> => {
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (read >= MAX_SOURCE_FILES || PASSED_OVER.has(entry.name) || entry.name.startsWith('.')) {
        continue;
      }
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(at);
      } else if (SOURCE_FILE.test(entry.name)) {
        read += 1;
        if ((await readText(at))?.includes(text) === true) {
          found.push(path.relative(projectDir, at).replaceAll('\\', '/'));
        }
      }
    }
  };
  await visit(projectDir);
  return found.toSorted(compareCodeUnits);
}
