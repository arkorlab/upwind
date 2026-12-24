import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { describe, expect, it } from 'vitest';

import { FUNCTION_COMPATIBILITY_DATE, FUNCTION_COMPATIBILITY_FLAGS } from '../src/function.ts';
import { compileRustRoute } from '../src/rust-routes/compiler.ts';

const TIMEOUT = 180_000;
/** A list that lives as long as the instance. `get` panics with it borrowed, `post` before it. */
const ROUTE = `
use std::cell::RefCell;

use js_sys::Object;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;
use web_sys::{Request, Response};

thread_local! { static SEEN: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) }; }

fn number(text: &str) -> String {
    text.parse::<u32>().unwrap().to_string()
}

#[wasm_bindgen]
pub fn get(request: Request, _params: Object) -> Result<Response, JsValue> {
    let url = request.url();
    SEEN.with_borrow_mut(|seen| {
        seen.push(number(url.rsplit('/').next().unwrap_or_default()));
        Response::new_with_opt_str(Some(&seen.join(" ")))
    })
}

#[wasm_bindgen]
pub async fn post(request: Request, _params: Object) -> Result<Response, JsValue> {
    let text = JsFuture::from(request.text()?).await?;
    let last = number(&text.as_string().unwrap_or_default());
    SEEN.with_borrow_mut(|seen| {
        seen.push(last);
        Response::new_with_opt_str(Some(&seen.join(" ")))
    })
}`;
const WORKER = `import * as route from './route.mjs';
export default { async fetch(request) {
  try { return await route[request.method](request, {}); }
  catch (error) { return new Response(String(error), { status: 500 }); }
}};`;
const PANIC = 'RuntimeError: unreachable';

interface ScriptModule {
  readonly type: 'ESModule';
  readonly path: string;
  readonly contents: string;
}

function script(name: string, contents: string): ScriptModule {
  return { type: 'ESModule', path: `/bundle/${name}`, contents };
}

/** The modules of a compiled route as a Function holds them, behind a Worker that calls it. */
async function serve(modulePath: string): Promise<Miniflare> {
  const directory = path.dirname(modulePath);
  const read = (name: string): Promise<string> => readFile(path.join(directory, name), 'utf8');
  const route = await read('route.mjs');
  const scripts = [
    script('worker.mjs', WORKER),
    script('route.mjs', route.replace('#upwind-rust-wasm', './route.wasm')),
    script('bindings.js', await read('bindings.js')),
    script('instance.mjs', await read('instance.mjs')),
  ];
  const wasm = await readFile(path.join(directory, 'bindings_bg.wasm'));
  return new Miniflare(
    convertV4MiniflareOptions({
      name: 'rust-panics',
      compatibilityDate: FUNCTION_COMPATIBILITY_DATE,
      compatibilityFlags: [...FUNCTION_COMPATIBILITY_FLAGS],
      modulesRoot: '/bundle',
      modules: [...scripts, { type: 'CompiledWasm', path: '/bundle/route.wasm', contents: wasm }],
      cf: false,
      telemetry: { enabled: false },
    }),
  );
}

// Beside the other tests of the compiler: the Rust workflow has the toolchain they need.
describe.runIf(process.env['UPWIND_TEST_RUST'] === '1')('a Rust route that panics', () => {
  it(
    'fails the request it panics in, and no other: not one that waits, nor the next',
    { timeout: TIMEOUT },
    async () => {
      const temporaryDirectory = await realpath(tmpdir());
      const projectDir = await mkdtemp(path.join(temporaryDirectory, 'upwind-rust-panics-'));
      const sourcePath = path.join(projectDir, 'app', 'seen', 'route.rs');
      await mkdir(path.dirname(sourcePath), { recursive: true });
      await writeFile(sourcePath, ROUTE);
      const outputDir = path.join(projectDir, '.upwind', 'compile');
      const { modulePath } = await compileRustRoute({ sourcePath, outputDir, projectDir });
      const runtime = await serve(modulePath);
      const ask = async (last: string, body?: ReadableStream | string): Promise<string> => {
        const response = await runtime.dispatchFetch(`https://rust.test/${last}`, {
          ...(body !== undefined && { method: 'POST', body, duplex: 'half' }),
          signal: AbortSignal.timeout(5000),
        });
        return await response.text();
      };
      try {
        await expect(ask('1')).resolves.toBe('1');
        await expect(ask('2')).resolves.toBe('1 2');
        await expect(ask('not-a-number')).resolves.toBe(PANIC);
        await expect(ask('3')).resolves.toBe('3');

        const upload = new TransformStream<Uint8Array, Uint8Array>();
        const waiting = ask('', upload.readable);
        const writer = upload.writable.getWriter();
        await writer.write(new TextEncoder().encode('4'));

        await expect(ask('', 'not a number')).resolves.toBe(PANIC);
        await expect(ask('5')).resolves.toBe('5');

        await writer.close();

        await expect(waiting).resolves.toBe('3 4');
        await expect(ask('6')).resolves.toBe('5 6');
      } finally {
        await runtime.dispose();
        await rm(projectDir, { recursive: true, force: true });
      }
    },
  );
});
