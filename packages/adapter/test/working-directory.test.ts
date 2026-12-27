import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { convertV4MiniflareOptions, Log, LogLevel, Miniflare } from 'miniflare';
import { rolldown } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import { bundleLinkedExternals } from '../src/linked-externals.ts';
import { FUNCTION_BANNER } from '../src/patches/banner.ts';
import { WasmCollector } from '../src/wasm.ts';

/** Every way a module works a path out from the working directory. */
const PATHS = `({
  resolved: path.resolve('content/a.md'),
  named: resolve('./content', 'a.md'),
  above: path.resolve('../other'),
  itself: path.resolve(),
  absolute: path.resolve('/elsewhere', 'a.md'),
  relative: path.relative('content', '/bundle/a.md'),
  url: pathToFileURL('content/a.md').href,
  read: readFileSync(path.resolve('content/a.md'), 'utf8'),
})`;

const FROM_THE_PROJECT = {
  resolved: '/bundle/content/a.md',
  named: '/bundle/content/a.md',
  above: '/other',
  itself: '/bundle',
  absolute: '/elsewhere/a.md',
  relative: '../a.md',
  url: 'file:///bundle/content/a.md',
  read: 'the text',
};

/** What the code answers in workerd, beside the module `linked.mjs` and a file of the project's. */
async function answered(app: string, linked = ''): Promise<unknown> {
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      modules: [
        {
          type: 'ESModule',
          path: 'main.mjs',
          contents: `import app from './app.cjs';
          export default { fetch: async () => Response.json(await app.answer()) };`,
        },
        { type: 'CommonJS', path: 'app.cjs', contents: app },
        { type: 'ESModule', path: 'linked.mjs', contents: linked },
        { type: 'Data', path: 'content/a.md', contents: Buffer.from('the text') },
      ],
      compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
      compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
      log: new Log(LogLevel.NONE),
      telemetry: { enabled: false },
    }),
  );
  try {
    const response = await runtime.dispatchFetch('https://function.test/');
    return await response.json();
  } finally {
    await runtime.dispose();
  }
}

describe('a relative path in a Function', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'upwind-working-directory-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  /** The application's own code, as the app bundle is written: CommonJS, under the banner. */
  async function appCode(source: string): Promise<string> {
    const file = path.join(root, 'app.mjs');
    await writeFile(file, source);
    await using bundle = await rolldown({
      input: file,
      platform: 'node',
      external: /^\.\/linked/u,
    });
    const { output } = await bundle.generate({ format: 'cjs', banner: FUNCTION_BANNER });
    return output[0].code;
  }

  it('starts from the project, as it does under Node.js, in code of the application’s', async () => {
    const code = await appCode(
      `import { readFileSync } from 'node:fs';
      import path, { resolve } from 'node:path';
      import { pathToFileURL } from 'node:url';
      const asLoaded = ${PATHS};
      export const answer = () => [asLoaded, ${PATHS}, require('path').resolve('content')];`,
    );

    await expect(answered(code)).resolves.toStrictEqual([
      FROM_THE_PROJECT,
      FROM_THE_PROJECT,
      '/bundle/content',
    ]);
  });

  it('starts from there in a package linked as an ES module as well', async () => {
    const distDir = path.join(root, '.next');
    const id = 'linked-0123456789abcdef';
    const installed = path.join(distDir, 'node_modules', id);
    await mkdir(installed, { recursive: true });
    await writeFile(
      path.join(installed, 'package.json'),
      '{"name":"linked","type":"module","exports":"./index.js"}',
    );
    await writeFile(
      path.join(installed, 'index.js'),
      `import { readFileSync } from 'fs';
      import path, { resolve } from 'path';
      import { pathToFileURL } from 'url';
      export const paths = ${PATHS};`,
    );
    const linked = await bundleLinkedExternals({
      kind: 'app',
      ids: [id],
      projectDir: root,
      distDir,
      workDir: path.join(root, 'work'),
      files: [],
      wasm: new WasmCollector(),
    });
    const [module] = linked!.modules;
    const code = await appCode(
      `export const answer = async () => (await import('./linked.mjs')).paths;`,
    );

    await expect(answered(code, await readFile(module!.file, 'utf8'))).resolves.toStrictEqual(
      FROM_THE_PROJECT,
    );
  });

  it('says of a part that is no path what Node.js says', async () => {
    const code = await appCode(
      `import path from 'node:path';
      export const answer = () => {
        try {
          return path.resolve('content', undefined);
        } catch (error) {
          return [error.code, error.message];
        }
      };`,
    );

    await expect(answered(code)).resolves.toStrictEqual([
      'ERR_INVALID_ARG_TYPE',
      expect.stringContaining('paths[1]'),
    ]);
  });
});
