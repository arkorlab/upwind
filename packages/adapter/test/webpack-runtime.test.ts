import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runInNewContext } from 'node:vm';

import { describe, expect, it, vi } from 'vitest';

import { type PatchContext, PatchError } from '../src/patches/types.ts';
import { webpackRuntimePatch } from '../src/patches/webpack-runtime.ts';
import { serverBundler } from '../src/server-bundler.ts';

const projectDir = path.resolve('webpack-project');
const distDir = path.join(projectDir, 'dist');
const server = path.join(distDir, 'server');
const chunk = path.join(server, 'chunks', 'named', 'one.js');
const file = path.join(server, 'webpack-runtime.js');
const context: PatchContext = {
  bundler: 'webpack',
  projectDir,
  distDir,
  chunks: [chunk, path.join(projectDir, 'dependency', 'server', 'chunks', 'outside.js')],
  wasm: [],
  instrumentation: undefined,
};

describe('the Webpack server chunk loader', () => {
  it.each(['require("./chunks/"+g.u(id))', 'require("./chunks/" + __webpack_require__.u(id))'])(
    'resolves %s using just the traces of this Function',
    (load) => {
      const alias = path.join(server, 'chunks', 'shared.js');
      const patched = webpackRuntimePatch.apply(
        `const __webpack_require__ = g; getChunk = id => ${load};`,
        file,
        { ...context, copies: new Map([[chunk, alias]]) },
      );
      const require = vi.fn((name: string) => name);
      const globals = {
        g: { u: (id: string) => `${id}.js` },
        require,
        getChunk: (id: string) => id,
      };
      // eslint-disable-next-line sonarjs/code-eval -- only the patched fixture is evaluated.
      runInNewContext(patched.contents, globals);

      expect(require).not.toHaveBeenCalled();
      expect(globals.getChunk('named/one')).toBe(alias);
      expect(() => globals.getChunk('outside')).toThrow('unknown Webpack server chunk');
      expect(require).toHaveBeenCalledTimes(1);
    },
  );

  it('matches only the two emitted server runtimes', () => {
    const matches = (candidate: string, ctx: PatchContext) => {
      return (
        webpackRuntimePatch.target.test(candidate.split(path.sep).join('/')) &&
        webpackRuntimePatch.matchesFile?.(candidate, ctx)
      );
    };

    expect(matches(file, context)).toBe(true);
    expect(matches(path.join(server, 'webpack-api-runtime.js'), context)).toBe(true);
    expect(
      matches(path.join(projectDir, 'dependency', 'server', 'webpack-runtime.js'), context),
    ).toBe(false);
    expect(matches(file, { ...context, bundler: 'turbopack' })).toBe(false);
  });

  it('preserves a Pages API runtime that has no chunks to load', () => {
    const api = path.join(server, 'webpack-api-runtime.js');
    const source = 'module.exports = { modules: {}, path: require("node:path") };';

    expect(webpackRuntimePatch.apply(source, api, context)).toStrictEqual({
      contents: source,
      edits: 0,
      notes: [],
    });
  });

  it.each([
    'require("./chunks/" + nextFilename(id))',
    'require("./chunks/" + g.u(id)); require("./chunks/" + g.u(other))',
  ])('refuses a changed or duplicated runtime loader', (source) => {
    expect(() => webpackRuntimePatch.apply(source, file, context)).toThrow(PatchError);
  });

  it('recognizes each server runtime and permits a static export with no runtime', async () => {
    const dist = await mkdtemp(path.join(tmpdir(), 'upwind-webpack-'));
    try {
      const directory = path.join(dist, 'server', 'chunks', 'ssr');
      await mkdir(directory, { recursive: true });

      await expect(serverBundler(dist, true)).resolves.toBeUndefined();
      await expect(serverBundler(dist, false)).rejects.toThrow('no supported');

      const webpack = path.join(dist, 'server', 'webpack-runtime.js');
      await writeFile(webpack, '');

      await expect(serverBundler(dist, false)).resolves.toBe('webpack');

      await writeFile(path.join(directory, '[turbopack]_runtime.js'), '');

      await expect(serverBundler(dist, false)).rejects.toThrow('both Turbopack and Webpack');

      await rm(webpack);

      await expect(serverBundler(dist, false)).resolves.toBe('turbopack');
    } finally {
      await rm(dist, { recursive: true, force: true });
    }
  });
});
