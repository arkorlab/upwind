/**
 * Writes a Next.js application of a chosen size and shape.
 *
 *   node src/generate.ts <dir> [--routes 200] [--server-mib 100] [--density dense|mixed|strings] …
 *
 * `README.md` has every option. The same options write the same files, byte for byte. What was
 * asked for is written beside them, to `large-app.json`, for `measure.ts` to put in its results.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { appFiles, type AppOptions } from './app.ts';
import { APP_OPTIONS, appOptions } from './options.ts';

export const OPTIONS_FILE = 'large-app.json';
/** What the generator writes, and so what it takes away before it writes again. */
const GENERATED = ['app', 'lib', 'data', 'native', '.next', '.arkor'];

export interface Written {
  readonly files: number;
  readonly bytes: number;
}

export async function writeApp(dir: string, options: AppOptions): Promise<Written> {
  // A directory of something else is not this command's to empty.
  if (existsSync(path.join(dir, 'app')) && !existsSync(path.join(dir, OPTIONS_FILE))) {
    throw new Error(`${dir} has an application this did not write`);
  }
  await mkdir(dir, { recursive: true });
  for (const name of GENERATED) {
    await rm(path.join(dir, name), { recursive: true, force: true });
  }
  let files = 0;
  let bytes = 0;
  const made = new Set<string>();
  for (const file of appFiles(options)) {
    const target = path.join(dir, file.path);
    const parent = path.dirname(target);
    if (!made.has(parent)) {
      await mkdir(parent, { recursive: true });
      made.add(parent);
    }
    await writeFile(target, file.text);
    files += 1;
    bytes += Buffer.byteLength(file.text);
  }
  await writeFile(path.join(dir, OPTIONS_FILE), `${JSON.stringify(options, null, 2)}\n`);
  return { files, bytes };
}

export async function readOptions(dir: string): Promise<AppOptions> {
  return JSON.parse(await readFile(path.join(dir, OPTIONS_FILE), 'utf8')) as AppOptions;
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({ options: APP_OPTIONS, allowPositionals: true });
  const [dir, ...rest] = positionals;
  if (dir === undefined || rest.length > 0) {
    process.stderr.write('usage: node src/generate.ts <dir> [options]; README.md lists them\n');
    process.exit(2);
  }
  const options = appOptions(values);
  const written = await writeApp(path.resolve(dir), options);
  process.stdout.write(
    `${dir}: ${written.files} files, ${(written.bytes / 1024 ** 2).toFixed(1)} MiB of source\n`,
  );
}
