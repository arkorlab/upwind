import { createHash } from 'node:crypto';

import { EMBEDDED_WASM_GLOBAL, standInFor } from '@stayingupwind/core/embedded-wasm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import add from '../../../../fixtures/next-minimal/wasm/add.wasm';
import { installEmbeddedWasm } from '../../src/embedded-wasm.ts';

/**
 * A package that has its WebAssembly as bytes, in workerd: it has them compiled, which workerd does
 * for nobody. The Function carries the module, compiled when it was uploaded. A package that decodes
 * its own out of its code gets a stand-in for it, and one that reads a file gets the file.
 */

const REFUSED = 'Wasm code generation disallowed by embedder';
/** The least there is to compile: a module's header, and nothing after it. */
const EMPTY = Uint8Array.of(0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00);
const DIGEST = 'a'.repeat(64);
const STAND_IN = standInFor(DIGEST);
/** What a package reads from a file of its: the same, with a section that says nothing. */
const FILE = Uint8Array.of(...EMPTY, 0x00, 0x01, 0x00);
const FILE_DIGEST = createHash('sha256').update(FILE).digest('hex');

const native = {
  compile: WebAssembly.compile,
  instantiate: WebAssembly.instantiate,
  Module: WebAssembly.Module,
};

function sumOf(instance: WebAssembly.Instance): unknown {
  return (instance.exports['add'] as (left: number, right: number) => number)(40, 2);
}

describe('installEmbeddedWasm', () => {
  /** What `wasm.mjs` does ahead of the runtime, in a Function with a module from its code and a file. */
  beforeEach(() => {
    const published = new Map([
      [DIGEST, add],
      [FILE_DIGEST, add],
    ]);
    Reflect.set(globalThis, EMBEDDED_WASM_GLOBAL, published);
    installEmbeddedWasm();
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, EMBEDDED_WASM_GLOBAL);
    Object.assign(WebAssembly, native);
  });

  it.each([
    ['a stand-in with the module it names', STAND_IN],
    ['the bytes of a file with the module they are', FILE],
  ])('answers %s, however it is compiled', async (_, bytes) => {
    const constructed = new WebAssembly.Module(bytes);
    const compiled = await WebAssembly.compile(bytes);
    const { module, instance } = await WebAssembly.instantiate(bytes);

    expect(constructed).toBe(add);
    expect(compiled).toBe(add);
    expect(module).toBe(add);
    expect(sumOf(instance)).toBe(42);
  });

  it.each([
    ['a stand-in', STAND_IN],
    ['a file', FILE],
  ])('finds %s in a buffer, in a view of part of one, and in a `Buffer`', async (_, bytes) => {
    const pool = new Uint8Array(bytes.byteLength + 20);
    pool.set(bytes, 11);
    const within = new DataView(pool.buffer, 11, bytes.byteLength);

    await expect(WebAssembly.compile(bytes.buffer)).resolves.toBe(add);
    await expect(WebAssembly.compile(within)).resolves.toBe(add);
    await expect(WebAssembly.compile(Buffer.from(bytes))).resolves.toBe(add);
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

  it('changes nothing in a Function that has no module to answer with', () => {
    Reflect.deleteProperty(globalThis, EMBEDDED_WASM_GLOBAL);
    Object.assign(WebAssembly, native);

    installEmbeddedWasm();

    expect(WebAssembly.compile).toBe(native.compile);
    expect(WebAssembly.instantiate).toBe(native.instantiate);
    expect(WebAssembly.Module).toBe(native.Module);
  });
});
