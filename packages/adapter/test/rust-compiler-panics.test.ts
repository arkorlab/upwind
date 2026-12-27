import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { compileRustRoute } from '../src/rust-routes/compiler.ts';
import { rustRoute } from './rust-route.ts';

/**
 * A compiled Rust route after a panic: the next request is answered, the panicking one is told, and
 * what the route was answering besides goes on. `rust-instances.test.ts` has the same without Rust,
 * and more of it.
 */

const TIMEOUT = 180_000;
/** Longer than any handler here takes, and shorter than a test may. */
const HANGS_MS = 2000;
const PANIC = 'RuntimeError: unreachable';
const ROUTE = `
use std::cell::RefCell;

use js_sys::{Function, Object, Promise, Reflect, Uint8Array};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::{JsFuture, spawn_local};
use web_sys::{Request, Response, TransformStream};

#[wasm_bindgen(inline_js = "export function shout(text) { return text.toUpperCase(); }")]
extern "C" {
    fn shout(text: &str) -> String;
}

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name = setTimeout)]
    fn set_timeout(callback: &Function, milliseconds: i32);
}

/// Exported beside the handlers, as a crate may: the glue has a class for it.
#[wasm_bindgen]
pub struct Counter {
    pub count: u32,
}

thread_local! {
    static CALLS: RefCell<u32> = const { RefCell::new(0) };
}

async fn sleep(milliseconds: i32) {
    let timer = Promise::new(&mut |resolve, _reject| set_timeout(&resolve, milliseconds));
    JsFuture::from(timer).await.unwrap();
}

fn name(params: &Object) -> Result<String, JsValue> {
    Ok(Reflect::get(params, &"name".into())?.as_string().unwrap_or_default())
}

/// The count is still borrowed when a bad name panics.
#[wasm_bindgen]
pub fn post(_request: Request, params: Object) -> Result<Response, JsValue> {
    let name = name(&params)?;
    let calls = CALLS.with_borrow_mut(|calls| {
        *calls += 1;
        assert!(name != "bad", "a visitor sent a bad name");
        *calls
    });
    if name == "err" {
        return Err(JsValue::from_str("an ordinary error"));
    }
    Response::new_with_opt_str(Some(&format!("{} {}", shout(&name), calls)))
}

#[wasm_bindgen]
pub async fn get(_request: Request, params: Object) -> Result<Response, JsValue> {
    let name = name(&params)?;
    sleep(5).await;
    assert!(name != "bad", "a visitor sent a bad name");
    Response::new_with_opt_str(Some(&shout(&name)))
}

/// The same with nothing to wait for before it panics.
#[wasm_bindgen]
pub async fn put(_request: Request, params: Object) -> Result<Response, JsValue> {
    let name = name(&params)?;
    assert!(name != "bad", "a visitor sent a bad name");
    sleep(5).await;
    Response::new_with_opt_str(Some(&shout(&name)))
}

/// A body that a task writes, chunk by chunk, after the answer has been given.
#[wasm_bindgen]
pub fn patch(_request: Request, _params: Object) -> Result<Response, JsValue> {
    let stream = TransformStream::new()?;
    let writer = stream.writable().get_writer()?;
    spawn_local(async move {
        for chunk in 0..3 {
            sleep(10).await;
            let bytes = Uint8Array::from(chunk.to_string().as_bytes());
            JsFuture::from(writer.write_with_chunk(&bytes)).await.unwrap();
        }
        JsFuture::from(writer.close()).await.unwrap();
    });
    Response::new_with_opt_readable_stream(Some(&stream.readable()))
}
`;

// The Rust workflow installs the same compiler, target and bindgen CLI used by a published build.
describe.runIf(process.env['UPWIND_TEST_RUST'] === '1')('a panic in a compiled Rust route', () => {
  let projectDir: string;
  let answer: (method: string, name: string) => Promise<string>;

  beforeAll(async () => {
    const temporaryDirectory = await realpath(tmpdir());
    projectDir = await mkdtemp(path.join(temporaryDirectory, 'upwind rust panics-'));
    const sourcePath = path.join(projectDir, 'app', 'route.rs');
    await mkdir(path.dirname(sourcePath), { recursive: true });
    await writeFile(sourcePath, ROUTE);
    const compiled = await compileRustRoute({
      sourcePath,
      outputDir: path.join(projectDir, '.upwind', 'compile'),
      projectDir,
    });
    const route = await rustRoute(compiled);
    answer = async (method, name) => {
      const request = new Request('https://example.com/', { method });
      const response = await route[method]?.(request, { name });
      return String(await response?.text());
    };
  }, TIMEOUT);

  /** A future that panicked throws where nothing can catch it, in the microtask that polled it. */
  beforeEach(() => {
    const { queueMicrotask: later } = globalThis;
    vi.stubGlobal('queueMicrotask', (callback: () => void) => {
      later(() => {
        try {
          callback();
        } catch (error) {
          if (!String(error).includes('unreachable')) throw error;
        }
      });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await rm(projectDir, { recursive: true, force: true });
  });

  /** What each request is answered with, all of them made in one turn of the event loop. */
  async function together(method: string, ...names: string[]): Promise<string[]> {
    return Promise.all(
      names.map(async (name) => {
        try {
          return await Promise.race([answer(method, name), delay(HANGS_MS, 'no answer')]);
        } catch (error) {
          return String(error);
        }
      }),
    );
  }

  it('answers the next request from globals that start over', async () => {
    await together('POST', 'bad');

    await expect(together('POST', 'a', 'b', 'bad', 'c', 'd')).resolves.toStrictEqual([
      'A 1',
      'B 2',
      PANIC,
      'C 1',
      'D 2',
    ]);
  });

  it('keeps the globals after an ordinary error', async () => {
    await together('POST', 'bad');

    await expect(together('POST', 'a', 'err', 'b')).resolves.toStrictEqual([
      'A 1',
      'an ordinary error',
      'B 3',
    ]);
  });

  it.each(['GET', 'PUT'])('fails only the %s requests whose future panicked', async (method) => {
    const body = answer('PATCH', '');

    await expect(together(method, 'a', 'bad', 'b', 'bad', 'c')).resolves.toStrictEqual([
      'A',
      PANIC,
      'B',
      PANIC,
      'C',
    ]);
    await expect(together(method, 'd')).resolves.toStrictEqual(['D']);
    // The instance the panic ended goes on writing the body it had begun.
    await expect(body).resolves.toBe('012');
  });
});
