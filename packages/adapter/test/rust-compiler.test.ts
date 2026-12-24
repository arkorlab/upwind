import { execFile } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { compileRustRoute } from '../src/rust-routes/compiler.ts';

const run = promisify(execFile);
const TIMEOUT = 180_000;
const ABI = `
use wasm_bindgen::prelude::*;
use web_sys::{Request, Response};

#[wasm_bindgen]
pub async fn get(_request: Request, params: js_sys::Object) -> Result<Response, JsValue> {
    let name = js_sys::Reflect::get(&params, &"name".into())?.as_string();
    Response::new_with_opt_str(name.as_deref())
}

#[wasm_bindgen]
pub fn post(request: Request) -> Result<Response, JsValue> {
    Response::new_with_opt_readable_stream(request.body().as_ref())
}`;

async function expectWasmText(wasm: string, expected: string): Promise<void> {
  await expect(readFile(wasm, 'latin1')).resolves.toContain(expected);
}

// The Rust workflow installs the same compiler, target and bindgen CLI used by a published build.
describe.runIf(process.env['UPWIND_TEST_RUST'] === '1')('rust route compiler', () => {
  let projectDir: string;
  let outputDir: string;
  let sourcePath: string;

  beforeEach(async () => {
    const temporaryDirectory = await realpath(tmpdir());
    projectDir = await mkdtemp(path.join(temporaryDirectory, 'upwind rust project-'));
    outputDir = path.join(projectDir, '.upwind', 'compile');
    sourcePath = path.join(projectDir, 'app', 'hello', 'route.rs');
    await mkdir(path.dirname(sourcePath), { recursive: true });
    await writeFile(path.join(projectDir, 'package.json'), '{"type":"commonjs"}');
    await writeFile(sourcePath, ABI);
  });

  afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true });
  });

  it(
    'compiles single-file methods and preserves a streaming Fetch body across the Wasm boundary',
    { timeout: TIMEOUT },
    async () => {
      const options = { sourcePath, outputDir, projectDir };
      const compiled = await compileRustRoute(options);

      expect(compiled.methods).toStrictEqual(['GET', 'POST']);
      expect(compiled.inputs).toStrictEqual([sourcePath]);
      await expect(compileRustRoute(options)).resolves.toStrictEqual(compiled);

      const directory = pathToFileURL(`${path.dirname(compiled.modulePath)}/`);
      const { default: bindings } = (await import(new URL('bindings.js', directory).href)) as {
        default: unknown;
      };
      type Get = (request: Request, params: { name: string }) => Promise<Response>;
      type Post = (request: Request) => Response;
      type Handlers = (module: WebAssembly.Module, bindings: unknown) => { GET: Get; POST: Post };
      const { handlers } = (await import(new URL('instance.mjs', directory).href)) as {
        handlers: Handlers;
      };
      const module = await WebAssembly.compile(await readFile(compiled.wasmPath));
      const { GET: get, POST: post } = handlers(module, bindings);
      const url = 'https://example.com/hello';

      await expect((await get(new Request(url), { name: 'Ada' })).text()).resolves.toBe('Ada');

      const stream = new TransformStream<Uint8Array, Uint8Array>();
      // Node's Fetch requires duplex to construct a Request whose body is a stream.
      const init: RequestInit & { duplex: 'half' } = {
        method: 'POST',
        body: stream.readable,
        duplex: 'half',
      };
      const response = post(new Request(url, init));
      const text = response.text();
      const writer = stream.writable.getWriter();
      await writer.write(new TextEncoder().encode('after headers'));
      await writer.close();

      await expect(text).resolves.toBe('after headers');

      const siblingSource = path.join(projectDir, 'app', 'sibling', 'route.rs');
      const siblingOutput = path.join(path.dirname(outputDir), 'sibling');
      await mkdir(path.dirname(siblingSource), { recursive: true });
      await writeFile(siblingSource, ABI.replace('pub async fn get(', 'pub async fn put('));
      await writeFile(sourcePath, ABI.replace('pub async fn get(', 'pub async fn patch('));
      const [edited, sibling] = await Promise.all([
        compileRustRoute(options),
        compileRustRoute({ projectDir, sourcePath: siblingSource, outputDir: siblingOutput }),
      ]);

      expect([sibling.methods, edited.methods]).toStrictEqual([
        ['POST', 'PUT'],
        ['POST', 'PATCH'],
      ]);
      expect(edited.modulePath).not.toBe(compiled.modulePath);
      await expect(readFile(compiled.wasmPath)).resolves.toBeDefined();
    },
  );

  it('repairs a missing module within an existing generation', { timeout: TIMEOUT }, async () => {
    const options = { sourcePath, outputDir, projectDir };
    const compiled = await compileRustRoute(options);
    // The immutable generation directory can outlive one deleted module.
    const originalModule = await readFile(compiled.modulePath);
    await rm(compiled.modulePath);
    const repaired = await compileRustRoute(options);

    expect(repaired.modulePath).toBe(compiled.modulePath);
    await expect(readFile(repaired.modulePath)).resolves.toStrictEqual(originalModule);
  });

  it(
    'uses a workspace lockfile and tracks a local dependency outside the route',
    { timeout: TIMEOUT },
    async () => {
      const manifestPath = path.join(path.dirname(sourcePath), 'Cargo.toml');
      const template = new URL('../src/rust-routes/template/Cargo.toml', import.meta.url);
      const manifest = (await readFile(template, 'utf8')).replace('[workspace]', '');
      const lib = path.join(projectDir, 'shared', 'src', 'lib.rs');
      const sharedRoot = path.join(projectDir, 'shared');
      const sharedManifest = path.join(sharedRoot, 'Cargo.toml');
      const dataDirectory = path.join(sharedRoot, 'data');
      const workspace = path.join(projectDir, 'Cargo.toml');
      const nested = path.join(path.dirname(lib), 'messages', 'hello.rs');
      await mkdir(path.dirname(nested), { recursive: true });
      await mkdir(dataDirectory);
      await writeFile(
        path.join(sharedRoot, 'build.rs'),
        'fn main() { println!("cargo::rerun-if-changed=."); println!("cargo::rerun-if-changed=data"); }',
      );
      await writeFile(lib, '#[path = "messages/hello.rs"] mod hello; pub use hello::MESSAGE;');
      await writeFile(nested, 'pub const MESSAGE: &str = ;');
      await writeFile(
        sharedManifest,
        '[package]\nname = "shared"\nversion = "0.0.0"\nedition = "2024"\n',
      );
      await writeFile(
        workspace,
        '[workspace]\nresolver = "3"\nmembers = ["app/hello", "shared"]\n',
      );
      await writeFile(manifestPath, `${manifest}\n[dependencies.shared]\nversion = "=0.0.0"\n`);
      await writeFile(
        sourcePath,
        ABI.replace('name.as_deref()', 'name.as_deref().or(Some(shared::MESSAGE))'),
      );
      // The shared Cargo package lives outside the Next.js app's project directory.
      const options = {
        sourcePath,
        outputDir,
        projectDir: path.join(projectDir, 'app'),
        development: true,
      };
      // Cargo reads the patch from the build's working directory, including when collecting
      // failed-build metadata. It is invisible to commands invoked from the workspace root.
      const configDir = path.join(options.projectDir, '.cargo');
      const config = path.join(configDir, 'config.toml');
      await mkdir(configDir);
      await writeFile(config, '[patch.crates-io]\nshared = { path = "../shared" }\n');

      await expect(compileRustRoute(options)).rejects.toThrow('commit the Cargo lockfile');

      const lock = path.join(projectDir, 'Cargo.lock');
      // Keep the tested dependency versions from the adapter's own lock, adding the local member.
      await writeFile(
        lock,
        await readFile(new URL('../src/rust-routes/template/Cargo.lock', import.meta.url)),
      );
      await run('cargo', ['metadata', '--format-version', '1'], { cwd: options.projectDir });
      const failed = compileRustRoute(options);

      await expect(failed).rejects.toHaveProperty(
        'inputs',
        expect.arrayContaining([
          lib,
          nested,
          sharedManifest,
          manifestPath,
          lock,
          workspace,
          config,
        ]),
      );
      await expect(failed).rejects.toThrow('expected expression');

      // A Rust source can include files outside both the app and every local Cargo package.
      const asset = path.join(projectDir, 'content', 'message.txt');
      await mkdir(path.dirname(asset));
      await writeFile(asset, 'first external message');
      await writeFile(
        nested,
        'pub const MESSAGE: &str = include_str!("../../../content/message.txt");',
      );
      // The adapter consumes Cargo's depfile even when the workspace normally strips this prefix.
      await mkdir(path.join(projectDir, '.cargo'));
      await writeFile(
        path.join(projectDir, '.cargo', 'config.toml'),
        '[build]\ndep-info-basedir = "."\n',
      );

      const compiled = await compileRustRoute(options);

      expect(compiled.inputs).toStrictEqual(
        expect.arrayContaining([
          sharedRoot,
          dataDirectory,
          asset,
          lib,
          nested,
          sharedManifest,
          manifestPath,
          sourcePath,
          config,
          lock,
          workspace,
        ]),
      );
      expect(new Set(compiled.assetInputs)).toStrictEqual(
        new Set([asset, lib, nested, path.join(sharedRoot, 'build.rs'), sourcePath]),
      );

      await writeFile(asset, 'updated external message');
      const updated = await compileRustRoute(options);

      await expect(readFile(updated.wasmPath, 'latin1')).resolves.toContain(
        'updated external message',
      );

      const originalLock = await readFile(lock, 'utf8');
      await writeFile(
        sharedManifest,
        (await readFile(sharedManifest, 'utf8')).replace('0.0.0', '1.0.0'),
      );

      await expect(compileRustRoute(options)).rejects.toThrow(/lock/iu);
      await expect(readFile(lock, 'utf8')).resolves.toBe(originalLock);
    },
  );

  it(
    'tracks the stdout rerun directives of a dependency build script that fails on its first run',
    { timeout: TIMEOUT },
    async () => {
      const cwd = path.dirname(sourcePath);
      const shared = path.join(projectDir, 'shared crate');
      const assets = path.join(projectDir, 'site content');
      const missing = path.join(assets, 'missing file.txt');
      const legacy = path.join(assets, 'legacy file.txt');
      const stderr = path.join(assets, 'stderr file.txt');
      const malformed = path.join(assets, 'malformed file.txt');
      const colored = path.join(assets, 'colored file.txt');
      const template = new URL('../src/rust-routes/template/', import.meta.url);
      const manifest = await readFile(new URL('Cargo.toml', template), 'utf8');
      await mkdir(shared);
      await mkdir(assets);
      await writeFile(legacy, 'existing dependency');
      await writeFile(
        path.join(cwd, 'Cargo.lock'),
        await readFile(new URL('Cargo.lock', template)),
      );
      await writeFile(
        path.join(cwd, 'Cargo.toml'),
        `${manifest}\n[dependencies.shared]\npath = "../../shared crate"\n`,
      );
      await writeFile(
        path.join(shared, 'Cargo.toml'),
        '[package]\nname = "shared"\nversion = "0.0.0"\nedition = "2024"\n[lib]\npath = "lib.rs"\n',
      );
      await writeFile(path.join(shared, 'lib.rs'), '');
      await writeFile(
        path.join(shared, 'build.rs'),
        `fn main() {
    println!("cargo::rerun-if-changed=../site content/missing file.txt");
    println!("   cargo:rerun-if-changed=../site content/legacy file.txt   ");
    eprintln!("cargo::rerun-if-changed=../site content/stderr file.txt");
    println!("message cargo:rerun-if-changed=../site content/malformed file.txt");
    println!("\\x1b[32mcargo::rerun-if-changed=../site content/colored file.txt\\x1b[0m");
    std::fs::read("../site content/missing file.txt").expect("missing site content");
}`,
      );
      await run('cargo', ['metadata', '--format-version', '1'], { cwd });
      const options = { projectDir: cwd, outputDir, sourcePath, development: true };
      const failed = compileRustRoute(options);
      const sources = [
        sourcePath,
        path.join(cwd, 'Cargo.toml'),
        path.join(cwd, 'Cargo.lock'),
        path.join(shared, 'Cargo.toml'),
        path.join(shared, 'build.rs'),
        path.join(shared, 'lib.rs'),
      ];

      await expect(failed).rejects.toThrow('missing site content');
      await expect(failed).rejects.toHaveProperty(
        'inputs',
        expect.arrayContaining([missing, legacy]),
      );

      for (const file of [stderr, malformed, colored]) {
        await expect(failed).rejects.toHaveProperty('inputs', expect.not.arrayContaining([file]));
      }

      await expect(failed).rejects.toHaveProperty('assetInputs', [sourcePath]);
      await expect(failed).rejects.toHaveProperty('sourceInputs', expect.arrayContaining(sources));
      await expect(failed).rejects.toHaveProperty(
        'sourceInputs',
        expect.not.arrayContaining([legacy]),
      );

      await writeFile(missing, 'available after the first build');

      const compiled = await compileRustRoute(options);

      expect(compiled.methods).toStrictEqual(['GET', 'POST']);
      expect(new Set(compiled.sourceInputs)).toStrictEqual(new Set(sources));
    },
  );

  it(
    'tracks Cargo config discovery, recursive includes and legacy precedence',
    { timeout: TIMEOUT },
    async () => {
      const options = { projectDir, sourcePath, outputDir, development: true };
      const dir = path.join(projectDir, '.cargo');
      const modern = path.join(dir, 'config.toml');
      const legacy = path.join(dir, 'config');
      const include = path.join(dir, 'env.toml');
      const optional = path.join(dir, 'optional.toml');
      await writeFile(
        sourcePath,
        ABI.replace('name.as_deref()', 'name.as_deref().or(option_env!("UPWIND_RUST_MESSAGE"))'),
      );
      const first = await compileRustRoute(options);

      expect(first.inputs).toStrictEqual(expect.arrayContaining([modern, legacy]));

      await mkdir(dir);
      await writeFile(modern, 'include = ["env.toml"]\n');
      await writeFile(include, 'include = [{ path = "optional.toml", optional = true }]\n');
      const configured = await compileRustRoute(options);

      expect(configured.inputs).toStrictEqual(
        expect.arrayContaining([modern, legacy, include, optional]),
      );

      await writeFile(optional, '[env]\nUPWIND_RUST_MESSAGE = "from included config"\n');
      const updated = await compileRustRoute(options);

      await expect(readFile(updated.wasmPath, 'latin1')).resolves.toContain('from included config');

      await writeFile(legacy, '[env]\nUPWIND_RUST_MESSAGE = "from legacy config"\n');
      const shadowed = await compileRustRoute(options);

      expect(shadowed.inputs).toContain(legacy);
      expect(shadowed.inputs).not.toContain(modern);
      expect(shadowed.inputs).not.toContain(include);
      expect(shadowed.assetInputs).toStrictEqual([sourcePath]);
      await expect(readFile(shadowed.wasmPath, 'latin1')).resolves.toContain('from legacy config');
    },
  );

  it(
    'tracks invalid workspace and external dependency manifests before compilation',
    { timeout: TIMEOUT },
    async () => {
      const cwd = path.dirname(sourcePath);
      const workspace = path.join(path.dirname(cwd), 'Cargo.toml');
      const members = '[workspace]\nresolver = "3"\nmembers = ["hello"]\n';
      const external = path.join(projectDir, 'external crate', 'Cargo.toml');
      const dependency =
        '[package]\nname = "external"\nversion = "0.0.0"\nedition = "2024"\n[lib]\npath = "lib.rs"\n';
      const template = new URL('../src/rust-routes/template/', import.meta.url);
      const manifest = (await readFile(new URL('Cargo.toml', template), 'utf8')).replace(
        '[workspace]',
        '',
      );
      await mkdir(path.dirname(external));
      await writeFile(external, dependency);
      await writeFile(path.join(path.dirname(external), 'lib.rs'), '');
      await writeFile(workspace, members);
      await writeFile(
        path.join(cwd, 'Cargo.toml'),
        `${manifest}\n[dependencies.external]\npath = "../../external crate"\n`,
      );
      await writeFile(
        path.join(path.dirname(workspace), 'Cargo.lock'),
        await readFile(new URL('Cargo.lock', template)),
      );
      await run('cargo', ['metadata', '--format-version', '1'], { cwd });
      const options = { projectDir: cwd, sourcePath, outputDir, development: true };

      // locate-project fails before it can print the enclosing workspace manifest.
      await writeFile(workspace, '[workspace');

      await expect(compileRustRoute(options)).rejects.toHaveProperty(
        'inputs',
        expect.arrayContaining([workspace]),
      );

      // fetch --locked can fail before any rustc JSON or depfile is available.
      await writeFile(workspace, members);
      await rm(external);
      const missing = compileRustRoute(options);

      await expect(missing).rejects.toHaveProperty('inputs', expect.arrayContaining([external]));
      await expect(missing).rejects.toThrow(/failed to read/u);

      await writeFile(external, '[package');
      const invalid = compileRustRoute(options);

      await expect(invalid).rejects.toHaveProperty('inputs', expect.arrayContaining([external]));
      await expect(invalid).rejects.toHaveProperty(
        'sourceInputs',
        expect.arrayContaining([external]),
      );
      await expect(invalid).rejects.toHaveProperty('assetInputs', [sourcePath]);
      await expect(invalid).rejects.toThrow(/unclosed table/u);

      await writeFile(external, dependency);

      await expect(compileRustRoute(options)).resolves.toHaveProperty('methods', ['GET', 'POST']);
    },
  );

  it('preserves Cargo diagnostics when an input path is too long to resolve', async () => {
    const dir = path.dirname(sourcePath);
    const manifest = path.join(dir, 'Cargo.toml');
    await writeFile(manifest, '[package');
    // The manifest is rejected before rustc reads the target. readlink on this component
    // then raises ENAMETOOLONG while collecting error recovery watches.
    const input = path.join(dir, 'x'.repeat(300));
    const failed = compileRustRoute({
      projectDir,
      outputDir,
      sourcePath: input,
      development: true,
    });

    await expect(failed).rejects.toThrow(/unclosed table/u);
    await expect(failed).rejects.toHaveProperty(
      'inputs',
      expect.arrayContaining([input, manifest]),
    );
  });

  it(
    'tracks symlink chains and rebuilds an older retargeted Cargo input without changing its mtime',
    { timeout: TIMEOUT * 2 },
    async () => {
      const root = path.dirname(sourcePath);
      const links = path.join(projectDir, 'links');
      const shared = path.join(projectDir, 'shared');
      const directoryLink = path.join(root, 'content');
      const pointer = path.join(links, 'message');
      const input = path.join(directoryLink, 'message');
      const first = path.join(shared, 'first');
      const second = path.join(shared, 'older');
      const missing = path.join(shared, 'missing');
      await mkdir(links);
      await mkdir(shared);
      await mkdir(directoryLink);
      await writeFile(input, 'original regular file');
      await symlink(path.relative(links, first), pointer);
      await writeFile(first, 'initial symlink contents');
      await utimes(first, 1, 1);
      await writeFile(second, 'older target contents');
      await utimes(second, 1, 1);
      await writeFile(
        sourcePath,
        ABI.replace('name.as_deref()', 'Some(include_str!("content/message"))'),
      );
      const options = { projectDir: path.dirname(root), sourcePath, outputDir, development: true };
      // Start with a production cache: a later dev or production build can reuse this checkout.
      const original = await compileRustRoute({ ...options, development: false });

      await expectWasmText(original.wasmPath, 'original regular file');

      await rename(directoryLink, path.join(root, 'saved-content'));
      await symlink(links, directoryLink, 'dir');
      const compiled = await compileRustRoute(options);

      expect(compiled.inputs).toStrictEqual(
        expect.arrayContaining([input, directoryLink, pointer, first]),
      );

      await expectWasmText(compiled.wasmPath, 'initial symlink contents');

      await writeFile(first, 'edited physical contents');
      const updated = await compileRustRoute(options);

      await expectWasmText(updated.wasmPath, 'edited physical contents');

      // A failed build may return before Cargo emits its depfile. Keep the last successful
      // input list to detect a retarget while the manifest is being repaired.
      const invalidManifest = path.join(root, 'Cargo.toml');
      await writeFile(invalidManifest, '[package');

      await expect(compileRustRoute(options)).rejects.toThrow(/unclosed table/u);

      const pending = path.join(links, 'pending');
      await symlink(path.relative(links, second), pending);
      await rename(pending, pointer);
      await rm(invalidManifest);
      const moved = await compileRustRoute(options);
      const production = await compileRustRoute({ ...options, development: false });

      expect({
        input: moved.inputs.filter((file) => file === first || file === second),
        production: production.modulePath,
      }).toStrictEqual({ input: [second], production: moved.modulePath });

      await expectWasmText(moved.wasmPath, 'older target contents');

      // Revisit a layout after somebody replaced its inactive file with older new bytes.
      await writeFile(pending, 'replacement in historical layout');
      await utimes(pending, 1, 1);
      await rename(pending, first);
      await symlink(path.relative(links, first), pending);
      await rename(pending, pointer);
      const revisited = await compileRustRoute({ ...options, development: false });

      await expectWasmText(revisited.wasmPath, 'replacement in historical layout');

      await symlink(path.relative(links, missing), pending);
      await rename(pending, pointer);

      await expect(compileRustRoute(options)).rejects.toHaveProperty(
        'inputs',
        expect.arrayContaining([input, directoryLink, pointer, missing]),
      );

      await writeFile(missing, 'repaired symlink contents');
      const repaired = await compileRustRoute(options);

      await expectWasmText(repaired.wasmPath, 'repaired symlink contents');
    },
  );

  async function prepareManifest(layout: string): Promise<void> {
    if (layout !== 'workspace') return;
    const template = new URL('../src/rust-routes/template/', import.meta.url);
    const manifest = (await readFile(new URL('Cargo.toml', template), 'utf8')).replace(
      '[workspace]',
      '',
    );
    await writeFile(path.join(path.dirname(sourcePath), 'Cargo.toml'), manifest);
    await writeFile(
      path.join(projectDir, 'Cargo.toml'),
      '[workspace]\nresolver = "3"\nmembers = ["app/hello"]\n',
    );
    await writeFile(
      path.join(projectDir, 'Cargo.lock'),
      await readFile(new URL('Cargo.lock', template)),
    );
  }

  it.each(['generated', 'workspace'])(
    'tracks missing include and module files on the first failed %s build',
    { timeout: TIMEOUT },
    async (layout) => {
      await prepareManifest(layout);
      const options = { projectDir, outputDir, sourcePath, development: true };
      const dir = path.join(projectDir, 'content', 'pending');
      const text = path.join(dir, 'missing text');
      const bytes = path.join(dir, 'bytes');
      const included = path.join(dir, 'included.rs');
      const module = path.join(dir, 'module.rs');
      const fake = path.join(dir, 'a compiler message is not a file');
      const forged = JSON.stringify(
        `couldn't read \`${fake}\`: No such file or directory (os error 2)`,
      );
      const assets = [
        'use std::include_str as asset; const TEXT: &str = asset!("../../content/pending/missing text");',
        'const BYTES: &[u8] = core::include_bytes!("../../content/pending/bytes");',
      ];
      await writeFile(sourcePath, [ABI, ...assets, `compile_error!(${forged});`].join('\n'));
      const failed = compileRustRoute(options);

      await expect(failed).rejects.toHaveProperty('inputs', expect.arrayContaining([text, bytes]));
      await expect(failed).rejects.toHaveProperty('inputs', expect.not.arrayContaining([fake]));

      const code = 'include!("../../content/pending/included.rs");';
      await writeFile(sourcePath, [ABI, code].join('\n'));
      const failedInclude = compileRustRoute(options);

      await expect(failedInclude).rejects.toHaveProperty(
        'inputs',
        expect.arrayContaining([included]),
      );
      await expect(failedInclude).rejects.toHaveProperty('assetInputs', [sourcePath]);

      const declaration = '#[path = "../../content/pending/module.rs"]\npub(crate) mod shared;';
      await writeFile(sourcePath, [ABI, declaration].join('\n'));

      await expect(compileRustRoute(options)).rejects.toHaveProperty(
        'inputs',
        expect.arrayContaining([module]),
      );

      await mkdir(dir, { recursive: true });
      await Promise.all([text, bytes, included, module].map((file) => writeFile(file, '')));
      await writeFile(sourcePath, [ABI, ...assets, code, declaration].join('\n'));

      await expect(compileRustRoute(options)).resolves.toHaveProperty('methods', ['GET', 'POST']);
    },
  );
});
