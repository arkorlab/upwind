import { execFile } from 'node:child_process';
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
import { promisify } from 'node:util';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { withCargoTarget } from '../src/rust-routes/cargo-target.ts';
import { compileRustRoute } from '../src/rust-routes/compiler.ts';

vi.mock(import('node:fs/promises'), async (original) => {
  const fs = await original();
  return { ...fs, writeFile: vi.fn(fs.writeFile) };
});

const run = promisify(execFile);
const triple = 'wasm32-unknown-unknown';

async function fingerprint(target: string): Promise<string> {
  await mkdir(path.join(target, triple, 'release', '.fingerprint'), { recursive: true });
  return target;
}

async function writeRoute(file: string, source: string, kind: string): Promise<void> {
  if (kind === 'linked') {
    const actual = path.join(path.dirname(file), 'actual.rs');
    await writeFile(actual, source);
    await symlink(actual, file);
  } else {
    await writeFile(file, source);
  }
}

describe('incremental Cargo targets', () => {
  let project: string;
  let pool: string;

  beforeEach(async () => {
    const temporary = await realpath(tmpdir());
    project = await mkdtemp(path.join(temporary, 'upwind-cargo-cache-'));
    pool = path.join(project, 'targets');
  });

  afterEach(async () => {
    await rm(project, { recursive: true, force: true });
  });

  it('leaves no unreachable target when writing a private ticket fails', async () => {
    const failure = Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    vi.mocked(writeFile).mockRejectedValueOnce(failure);

    await expect(withCargoTarget(pool, triple, fingerprint)).rejects.toBe(failure);
    await expect(readdir(pool)).resolves.toStrictEqual([]);
  });

  it('preserves the Cargo diagnostic and reports an independent ticket cleanup failure', async () => {
    const diagnostic = new Error('invalid Rust handler');
    const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
    try {
      const build = withCargoTarget(pool, triple, async () => {
        const entries = await readdir(pool);
        const ticket = entries.find((name) => name.startsWith('ticket-'));
        if (ticket === undefined) throw new Error('missing active ticket');
        const file = path.join(pool, ticket);
        await rm(file);
        await mkdir(file);
        throw diagnostic;
      });

      await expect(build).rejects.toBe(diagnostic);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('Rust build cache'),
        expect.any(Error),
      );
    } finally {
      warn.mockRestore();
    }
  });

  it('admits one idle target after overlapping builds and recovers from an interrupted owner', async () => {
    const original = await withCargoTarget(pool, triple, fingerprint);
    // An invocation takes the idle ticket and exits before returning it.
    await rename(path.join(pool, 'idle'), path.join(pool, 'interrupted'));
    const second = await withCargoTarget(pool, triple, async (target) => {
      await fingerprint(target);
      return withCargoTarget(pool, triple, fingerprint);
    });

    expect(second).not.toBe(original);
    await expect(withCargoTarget(pool, triple, fingerprint)).resolves.toBe(second);
    await expect(readdir(pool)).resolves.toHaveLength(4); // interrupted ticket/target and idle ticket/target
  });

  it('starts cold after malformed or nonregular cache tickets and discards split build targets', async () => {
    await mkdir(pool);
    const idle = path.join(pool, 'idle');
    await writeFile(idle, '../outside');
    const initial = await withCargoTarget(pool, triple, fingerprint);
    await rm(idle);
    await mkdir(idle);
    await writeFile(path.join(idle, 'unexpected.txt'), 'preserved');
    const second = await withCargoTarget(pool, triple, (target) => Promise.resolve(target));

    const entries = await readdir(pool);
    const recovery = entries.find((entry) => entry.endsWith('.invalid'));

    expect(second).not.toBe(initial);
    expect(entries).toHaveLength(2);
    expect(entries).toContain(path.basename(initial));
    await expect(readFile(path.join(pool, recovery ?? '', 'unexpected.txt'), 'utf8')).resolves.toBe(
      'preserved',
    );
  });

  it.runIf(process.env['UPWIND_TEST_RUST'] === '1')(
    'discards unpublished Cargo caches on repeated first-build failures with a linked Cargo config',
    async () => {
      const sourcePath = path.join(project, 'route.rs');
      await writeFile(sourcePath, 'compile_error!("unfinished handler");');
      const config = path.join(project, '.cargo');
      await mkdir(config);
      await writeFile(path.join(project, 'shared.toml'), '[env]\nROUTE_MODE="local"');
      await symlink('../shared.toml', path.join(config, 'config.toml'));
      await writeFile(
        path.join(project, 'Cargo.toml'),
        '[package]\nname="unfinished"\nversion="0.1.0"\n[lib]\npath="route.rs"\ncrate-type=["cdylib"]',
      );
      await run('cargo', ['generate-lockfile', '--offline'], { cwd: project });
      const options = { sourcePath, outputDir: pool, projectDir: project, development: true };
      for (let attempt = 0; attempt < 2; attempt++) {
        await expect(compileRustRoute(options)).rejects.toThrow('unfinished handler');
        await expect(readdir(path.join(pool, 'linked-cargo'))).resolves.toStrictEqual([]);
      }

      await expect(readFile(path.join(pool, 'cargo-links.json'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
    },
  );

  it.runIf(process.env['UPWIND_TEST_RUST'] === '1').each(['ordinary', 'linked'])(
    'keeps only the confirmed Cargo cache when an %s route discovers a linked asset',
    { timeout: 180_000 },
    async (kind) => {
      const sourcePath = path.join(project, 'route.rs');
      await writeRoute(
        sourcePath,
        'use wasm_bindgen::prelude::*; #[wasm_bindgen] pub fn get() -> String { include_str!("message").into() }',
        kind,
      );
      const defaultTargets = path.join(pool, 'targets');
      await mkdir(defaultTargets, { recursive: true });
      await writeFile(path.join(project, 'text'), 'linked message');
      await symlink('text', path.join(project, 'message'));
      const options = { sourcePath, outputDir: pool, projectDir: project, development: true };
      const compiled = await compileRustRoute(options);
      const state = JSON.parse(await readFile(path.join(pool, 'cargo-links.json'), 'utf8')) as {
        cache: string;
      };
      const caches = path.join(pool, 'linked-cargo');

      expect(compiled.methods).toStrictEqual(['GET']);
      expect(compiled.inputs).toContain(path.join(project, 'text'));

      await expect(readdir(defaultTargets)).resolves.toStrictEqual([]);
      await expect(readdir(caches)).resolves.toStrictEqual([state.cache]);

      // This cache is now discoverable by other invocations. A later error must leave it available.
      await writeFile(sourcePath, 'compile_error!("editing");');

      await expect(compileRustRoute(options)).rejects.toThrow('editing');
      await expect(readdir(caches)).resolves.toStrictEqual([state.cache]);
    },
  );

  it.runIf(process.env['UPWIND_TEST_RUST'] === '1')(
    'retains fresh dependencies and generated absolute OUT_DIR paths after a route edit',
    { timeout: 180_000 },
    async () => {
      const dependency = path.join(project, 'dependency');
      await mkdir(dependency);
      await writeFile(
        path.join(dependency, 'Cargo.toml'),
        '[package]\nname="helper"\nversion="0.1.0"\nlinks="helper"\n[lib]\npath="lib.rs"',
      );
      await writeFile(path.join(dependency, 'lib.rs'), '');
      await writeFile(
        path.join(dependency, 'build.rs'),
        `fn main() {
        let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
        std::fs::write(out.join("text"), "hello").unwrap();
        let generated = format!("pub const TEXT: &str = include_str!({:?});", out.join("text"));
        std::fs::write(out.join("generated.rs"), generated).unwrap();
        println!("cargo::metadata=source={}", out.join("generated.rs").display());
      }`,
      );
      await writeFile(
        path.join(project, 'Cargo.toml'),
        '[package]\nname="route"\nversion="0.1.0"\n[lib]\npath="lib.rs"\n[dependencies]\nhelper={path="dependency"}',
      );
      await writeFile(
        path.join(project, 'build.rs'),
        'fn main() { println!("cargo::rustc-env=GENERATED={}", std::env::var("DEP_HELPER_SOURCE").unwrap()); }',
      );
      const source = path.join(project, 'lib.rs');
      const include = 'include!(env!("GENERATED"));';
      await writeFile(source, include);
      async function build(target: string) {
        const { stdout } = await run(
          'cargo',
          [
            'build',
            '--offline',
            '--release',
            '--target',
            triple,
            '--target-dir',
            target,
            '--message-format=json',
          ],
          {
            cwd: project,
            // Cargo 1.91+ shares this directory. Older releases ignore the setting.
            env: { ...process.env, CARGO_BUILD_BUILD_DIR: path.join(project, 'intermediate') },
          },
        );
        const artifacts = new Map<string, boolean>();
        for (const line of stdout.trimEnd().split('\n')) {
          const event = JSON.parse(line) as {
            reason: string;
            target?: { name: string };
            fresh: boolean;
          };
          if (event.reason === 'compiler-artifact' && event.target)
            artifacts.set(event.target.name, event.fresh);
        }
        return [artifacts.get('helper'), artifacts.get('route')];
      }
      const first = await withCargoTarget(pool, triple, build);
      await writeFile(source, `${include}\npub fn length() -> usize { TEXT.len() }`);
      const edited = await withCargoTarget(pool, triple, build);

      expect(first).toStrictEqual([false, false]);
      expect(edited).toStrictEqual([true, false]);
    },
  );
});
