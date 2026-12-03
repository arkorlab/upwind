import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { withCargoTarget } from '../src/rust-routes/cargo-target.ts';

const run = promisify(execFile);
const triple = 'wasm32-unknown-unknown';

async function fingerprint(target: string): Promise<string> {
  await mkdir(path.join(target, triple, 'release', '.fingerprint'), { recursive: true });
  return target;
}

describe('incremental Cargo targets', () => {
  let project: string;
  let pool: string;

  beforeEach(async () => {
    project = await mkdtemp(path.join(tmpdir(), 'upwind-cargo-cache-'));
    pool = path.join(project, 'targets');
  });

  afterEach(async () => {
    await rm(project, { recursive: true, force: true });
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
