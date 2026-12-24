/* eslint-disable security/detect-non-literal-fs-filename -- Every path belongs to a directory made here. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { onTestFinished } from 'vitest';

/** A `sharp` of `version` that encodes nothing, and keeps what was set, blocked and unblocked of it. */
function stub(version: string): string {
  return [
    'const loaders = [];',
    'const settings = [];',
    'module.exports = Object.assign(() => undefined, {',
    `  versions: ${JSON.stringify({ sharp: version })},`,
    '  loaders,',
    '  settings,',
    "  block: ({ operation }) => loaders.push(['block', ...operation]),",
    "  unblock: ({ operation }) => loaders.push(['unblock', ...operation]),",
    "  cache: (enabled) => settings.push(['cache', enabled]),",
    '  concurrency: (threads) => {',
    "    if (threads !== undefined) settings.push(['concurrency', threads]);",
    '    return 8;',
    '  },',
    '});',
  ].join('\n');
}

/** A project whose Next.js finds a `sharp` of `version`, let go once the test is over. */
export async function projectWithSharp(version: string): Promise<string> {
  const project = await mkdtemp(path.join(os.tmpdir(), 'upwind-sharp-'));
  onTestFinished(() => rm(project, { recursive: true, force: true }));
  for (const name of ['next', 'sharp']) {
    const directory = path.join(project, 'node_modules', name);
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'package.json'), JSON.stringify({ name, version }));
  }
  await writeFile(path.join(project, 'node_modules/sharp/index.js'), stub(version));
  return project;
}
