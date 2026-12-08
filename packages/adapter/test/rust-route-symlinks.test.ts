import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { withCargoCache } from '../src/rust-routes/cargo-target.ts';
import { compileRustRoute } from '../src/rust-routes/compiler.ts';
import { prepareCargoLinks, watchedCargoInputs } from '../src/rust-routes/symlink-inputs.ts';

describe('rust development symlink inputs', () => {
  let project: string;
  let output: string;

  beforeEach(async () => {
    const temporaryDirectory = await realpath(tmpdir());
    project = await mkdtemp(path.join(temporaryDirectory, 'rust-links-'));
    output = path.join(project, 'cache', 'route');
    await mkdir(output, { recursive: true });
  });

  afterEach(async () => {
    await rm(project, { recursive: true, force: true });
  });

  it('keeps the physical target of a declared Cargo source exact and outside sibling recovery', async () => {
    const source = path.join(project, 'lib.rs');
    const middle = path.join(project, 'pointer');
    const real = path.join(project, 'source.rs');
    await writeFile(real, '');
    await symlink(real, middle);
    await symlink(middle, source);
    const files = {
      inputs: new Set<string>(),
      assets: new Set([source]),
      sources: new Set([source]),
    };
    const result = await watchedCargoInputs(
      output,
      files,
      await prepareCargoLinks(output, [source]),
      true,
    );

    expect(new Set(result.inputs)).toStrictEqual(new Set([middle, real, source]));
    expect(new Set(result.sourceInputs)).toStrictEqual(new Set([real, source]));
    expect(result.assetInputs).toStrictEqual([source]);
  });

  async function startWithProductionInputs() {
    const source = path.join(project, 'route.rs');
    const config = path.join(project, '.cargo', 'config.toml');
    const files = {
      inputs: new Set([source]),
      assets: new Set<string>(),
      sources: new Set<string>(),
    };
    await writeFile(source, '');
    await watchedCargoInputs(output, files, await prepareCargoLinks(output, [source]), false);
    files.inputs.add(config);
    return { config, files, plan: await prepareCargoLinks(output, [source, config]), source };
  }

  it('keeps the warm Cargo cache when an optional dev config stays absent', async () => {
    const { config, files, plan } = await startWithProductionInputs();
    // Next can create unrelated files in the missing config’s nearest existing parent during Cargo.
    await delay(15);
    await writeFile(path.join(project, 'unrelated-output'), '');
    const result = await watchedCargoInputs(output, files, plan, true);

    expect(result.retry).toBeUndefined();
    expect(result.inputs).toContain(config);
    expect((await prepareCargoLinks(output)).cache).toBeNull();
  });

  it('rechecks a config supplied as a symlink after the warm Cargo build started', async () => {
    const { config, files, plan, source } = await startWithProductionInputs();
    await mkdir(path.dirname(config));
    await symlink(source, config);
    const result = await watchedCargoInputs(output, files, plan, true);

    expect(result.retry?.cache).toMatch(/^[\da-f]{64}$/u);
  });

  it.each([
    'broken JSON',
    'null',
    '{"paths":["relative"]}',
    ...['x'.repeat(300), 'bad\0path'].map((name) =>
      JSON.stringify({ paths: [path.resolve(name)], graph: '0'.repeat(64), cache: null }),
    ),
  ])(
    'recovers a damaged regular cache file (%s) without reusing unverified builds',
    async (invalid) => {
      const state = path.join(output, 'cargo-links.json');
      const source = path.join(project, 'route.rs');
      const files = {
        inputs: new Set([source]),
        assets: new Set<string>(),
        sources: new Set<string>(),
      };
      await writeFile(state, invalid);
      const first = await prepareCargoLinks(output, [source]);

      expect(first.cache).toMatch(/^[\da-f]{64}$/u);
      await expect(readFile(state, 'utf8')).resolves.toBe(invalid);

      await watchedCargoInputs(output, files, first, false);
      const healthy = await prepareCargoLinks(output);

      expect(healthy.cache).toBe(first.cache);

      await writeFile(state, invalid);
      const again = await prepareCargoLinks(output);

      expect(again.cache).toMatch(/^[\da-f]{64}$/u);
      expect(again.cache).not.toBe(healthy.cache);
    },
  );

  it.each(['changed', 'new'])('requires a confirmed build for a %s link', async (kind) => {
    const source = path.join(project, 'route.rs');
    const input = path.join(project, 'input');
    const first = path.join(project, 'first');
    const second = path.join(project, 'second');
    await writeFile(source, '');
    await writeFile(first, 'first');
    await writeFile(second, 'second');
    await symlink(first, input);
    const files = {
      inputs: new Set([input, source]),
      assets: new Set<string>(),
      sources: new Set<string>(),
    };
    const initial = await prepareCargoLinks(
      output,
      kind === 'changed' ? [source, input] : [source],
    );
    const replacement = path.join(project, 'new-link');
    await symlink(second, replacement);
    await rename(replacement, input);
    const result = await watchedCargoInputs(output, files, initial, false);

    expect(result.retry?.cache).toMatch(/^[\da-f]{64}$/u);
    expect(result.retry?.cache).not.toBe(initial.cache);
    await expect(readFile(path.join(output, 'cargo-links.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });

    await watchedCargoInputs(output, files, result.retry, false);
    const confirmed = await prepareCargoLinks(output);

    expect(confirmed.cache).toBe(result.retry?.cache);
  });

  async function publishedAsset() {
    const asset = path.join(project, 'input');
    await writeFile(path.join(project, 'a'), 'a');
    await writeFile(path.join(project, 'b'), 'b');
    await symlink('a', asset);
    const files = {
      inputs: new Set<string>(),
      assets: new Set([asset]),
      sources: new Set<string>(),
    };
    const initial = await prepareCargoLinks(output, [asset]);
    await withCargoCache(output, initial, () => watchedCargoInputs(output, files, initial, false));
    return { asset, files, initial };
  }

  it('rechecks a known link moved aside and restored while the build read a different asset', async () => {
    const { asset, files, initial } = await publishedAsset();
    const active = await prepareCargoLinks(output);

    expect(active.cache).toBe(initial.cache);

    const original = path.join(project, 'original');
    await delay(15);
    await rename(asset, original);
    await symlink('b', asset);

    await expect(readFile(asset, 'utf8')).resolves.toBe('b');

    await rm(asset);
    await rename(original, asset);

    const result = await watchedCargoInputs(output, files, active, false);

    expect(result.retry?.isProvisional()).toBe(true);

    // Even if the retry fails, the old cache may contain the temporary destination's bytes.
    const next = await prepareCargoLinks(output);

    expect(next.cache).not.toBe(initial.cache);
    expect(next.isProvisional()).toBe(true);
  });

  it('reclaims only its own cache when another build publishes the same transition', async () => {
    const { asset, files, initial } = await publishedAsset();
    const replacement = path.join(project, 'replacement');
    await symlink('b', replacement);
    await rename(replacement, asset);
    const failing = await prepareCargoLinks(output);
    const winning = await prepareCargoLinks(output, [asset]);

    await expect(
      withCargoCache(output, failing, async () => {
        await withCargoCache(output, winning, () =>
          watchedCargoInputs(output, files, winning, true),
        );
        throw new Error('Cargo failed');
      }),
    ).rejects.toThrow('Cargo failed');
    expect(failing.cache).not.toBe(winning.cache);

    const caches = await readdir(path.join(output, 'linked-cargo'));

    expect(new Set(caches)).toStrictEqual(new Set([initial.cache, winning.cache]));
    expect((await prepareCargoLinks(output)).cache).toBe(winning.cache);
  });

  it('refuses a symlink in the generated state or a private Cargo build directory', async () => {
    const outside = path.join(project, 'outside');
    const source = path.join(project, 'route.rs');
    const state = path.join(output, 'cargo-links.json');
    await mkdir(outside);
    const authored = path.join(outside, 'authored');
    await writeFile(authored, 'preserve');
    await symlink(authored, state);

    await expect(prepareCargoLinks(output)).rejects.toThrow('regular file');
    await expect(readFile(authored, 'utf8')).resolves.toBe('preserve');

    await rm(state);
    await writeFile(source, '');
    const files = {
      inputs: new Set<string>(),
      assets: new Set([source]),
      sources: new Set([source]),
    };
    await watchedCargoInputs(output, files, await prepareCargoLinks(output, [source]), true);
    await rm(source);
    await symlink(authored, source);
    await symlink(outside, path.join(output, 'linked-cargo'), 'dir');

    await expect(
      compileRustRoute({
        projectDir: project,
        outputDir: output,
        sourcePath: source,
        development: true,
      }),
    ).rejects.toThrow('Rust route build path must be a directory');
  });
});
