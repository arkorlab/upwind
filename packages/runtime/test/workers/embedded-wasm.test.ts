import { EMBEDDED_WASM_GLOBAL, standInFor } from '@stayingupwind/core/embedded-wasm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import add from '../../../../fixtures/next-minimal/wasm/add.wasm';
import { installEmbeddedWasm } from '../../src/embedded-wasm.ts';

/**
 * A package that carries its WebAssembly in its own code, in workerd: it decodes the bytes and has
 * them compiled, which workerd does for nobody. What it decodes in a Function is a stand-in for a
 * module the Function carries, compiled when it was uploaded.
 */

const REFUSED = 'Wasm code generation disallowed by embedder';
/** The least there is to compile: a module's header, and nothing after it. */
const EMPTY = Uint8Array.of(0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00);
const DIGEST = 'a'.repeat(64);
const STAND_IN = standInFor(DIGEST);

const native = {
  compile: WebAssembly.compile,
  instantiate: WebAssembly.instantiate,
  Module: WebAssembly.Module,
};

function sumOf(instance: WebAssembly.Instance): unknown {
  return (instance.exports['add'] as (left: number, right: number) => number)(40, 2);
}

describe('installEmbeddedWasm', () => {
  /** What `wasm.mjs` does ahead of the runtime, in a Function with a module taken out of its code. */
  beforeEach(() => {
    Reflect.set(globalThis, EMBEDDED_WASM_GLOBAL, new Map([[DIGEST, add]]));
    installEmbeddedWasm();
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, EMBEDDED_WASM_GLOBAL);
    Object.assign(WebAssembly, native);
  });

  it('answers a stand-in with the module it names, however it is compiled', async () => {
    const constructed = new WebAssembly.Module(STAND_IN);
    const compiled = await WebAssembly.compile(STAND_IN);
    const { module, instance } = await WebAssembly.instantiate(STAND_IN);

    expect(constructed).toBe(add);
    expect(compiled).toBe(add);
    expect(module).toBe(add);
    expect(sumOf(instance)).toBe(42);
  });

  it('finds it in a buffer, in a view of part of one, and in a `Buffer`', async () => {
    const pool = new Uint8Array(STAND_IN.byteLength + 20);
    pool.set(STAND_IN, 11);
    const within = new DataView(pool.buffer, 11, STAND_IN.byteLength);

    await expect(WebAssembly.compile(STAND_IN.buffer)).resolves.toBe(add);
    await expect(WebAssembly.compile(within)).resolves.toBe(add);
    await expect(WebAssembly.compile(Buffer.from(STAND_IN))).resolves.toBe(add);
  });

  it('answers with what the application knows a module by', () => {
    const module = new WebAssembly.Module(STAND_IN);

    expect(module).toBeInstanceOf(WebAssembly.Module);
    expect(WebAssembly.Module.exports(module)).toStrictEqual([{ name: 'add', kind: 'function' }]);
    expect(sumOf(new WebAssembly.Instance(module))).toBe(42);
  });

  it('instantiates a compiled module as workerd does', async () => {
    const instance = await WebAssembly.instantiate(add);

    expect(instance).toBeInstanceOf(WebAssembly.Instance);
    expect(sumOf(instance)).toBe(42);
  });

  it.each([
    ['a module of an application’s own', EMPTY],
    ['a stand-in for a module the Function has not', standInFor('b'.repeat(64))],
  ])('leaves %s to workerd, which refuses it', async (_, bytes) => {
    expect(() => new WebAssembly.Module(bytes)).toThrow(REFUSED);
    await expect(WebAssembly.compile(bytes)).rejects.toThrow(REFUSED);
    await expect(WebAssembly.instantiate(bytes)).rejects.toThrow(REFUSED);
  });

  it('changes nothing in a Function whose code had no module in it', () => {
    Reflect.deleteProperty(globalThis, EMBEDDED_WASM_GLOBAL);
    Object.assign(WebAssembly, native);

    installEmbeddedWasm();

    expect(WebAssembly.compile).toBe(native.compile);
    expect(WebAssembly.instantiate).toBe(native.instantiate);
    expect(WebAssembly.Module).toBe(native.Module);
  });
});
