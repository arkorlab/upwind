import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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

// The Rust workflow installs the same compiler, target and bindgen CLI used by a published build.
describe.runIf(process.env['UPWIND_TEST_RUST'] === '1')('rust route compiler', () => {
  let projectDir: string;
  let outputDir: string;
  let sourcePath: string;

  beforeEach(async () => {
    projectDir = await mkdtemp(path.join(tmpdir(), 'upwind rust project-'));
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

      const { initSync, get, post } = (await import(
        pathToFileURL(path.join(path.dirname(compiled.modulePath), 'bindings.js')).href
      )) as {
        initSync: (input: { module: WebAssembly.Module }) => void;
        get: (request: Request, params: { name: string }) => Promise<Response>;
        post: (request: Request) => Response;
      };
      initSync({ module: await WebAssembly.compile(await readFile(compiled.wasmPath)) });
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
      await writeFile(manifestPath, `${manifest}\n[dependencies.shared]\npath = "../../shared"\n`);
      await writeFile(
        sourcePath,
        ABI.replace('name.as_deref()', 'name.as_deref().or(Some(shared::MESSAGE))'),
      );
      // The shared Cargo package lives outside the Next.js app's project directory.
      const options = { sourcePath, outputDir, projectDir: path.join(projectDir, 'app') };

      await expect(compileRustRoute(options)).rejects.toThrow('commit the Cargo lockfile');

      const lock = path.join(projectDir, 'Cargo.lock');
      // Keep the tested dependency versions from the adapter's own lock, adding the local member.
      await writeFile(
        lock,
        await readFile(new URL('../src/rust-routes/template/Cargo.lock', import.meta.url)),
      );
      await run('cargo', ['metadata', '--format-version', '1'], { cwd: projectDir });
      const failed = compileRustRoute(options);

      await expect(failed).rejects.toHaveProperty(
        'inputs',
        expect.arrayContaining([lib, nested, sharedManifest, manifestPath, lock, workspace]),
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
          lock,
          workspace,
        ]),
      );

      await writeFile(asset, 'updated external message');
      const updated = await compileRustRoute(options);

      expect(updated.modulePath).not.toBe(compiled.modulePath);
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
});
