import { describe, expect, it } from 'vitest';

import { repeatableBindings } from '../src/rust-routes/route-module.ts';

type Method = () => unknown;
interface Bindings {
  readonly initSync: (input: { module: string }) => void;
  readonly forget: () => void;
  readonly DELETE: Method;
  readonly GET: Method;
}
type MakeBindings = (engine: string, queue: string) => Bindings;

/** The statements `wasm-bindgen --target web` writes, down to what each kind of them comes to. */
const GLUE = `/* @ts-self-types="./bindings.d.ts" */
import { sep } from 'node:path';

/**
 * 呼ばれた回数と、メモリーの見え方
 */
export function get() {
    if (view === null) view = \`view of \${wasm}\`;
    return [++calls, view, sep, new Count().name, queueMicrotask, WebAssembly];
}
export class Count { name = '数'; }
function _delete() { return view; }
export { _delete as delete };

let view = null;
let calls = 0, wasm;
if (!('at' in [])) calls = undefined;

function initSync({ module }) { wasm = module; }
async function __wbg_init() { throw new Error('a compiled module is not fetched'); }
export { initSync, __wbg_init as default };
`;

async function load(): Promise<MakeBindings> {
  const methods = new Map([
    ['DELETE', 'delete'],
    ['GET', 'get'],
  ]);
  const source = encodeURIComponent(repeatableBindings(GLUE, methods));
  const module = (await import(`data:text/javascript,${source}`)) as { default: MakeBindings };
  return module.default;
}

describe('the bindings of a Rust route', () => {
  it('are made anew for each instance, over the globals they are given', async () => {
    const bindings = await load();
    const first = bindings('engine 1', 'queue 1');
    const second = bindings('engine 2', 'queue 2');
    first.initSync({ module: 'module 1' });
    second.initSync({ module: 'module 2' });
    const calls = [first, first, second].map(({ GET: get }) => get());

    expect(calls).toStrictEqual([
      [1, 'view of module 1', '/', '数', 'queue 1', 'engine 1'],
      [2, 'view of module 1', '/', '数', 'queue 1', 'engine 1'],
      [1, 'view of module 2', '/', '数', 'queue 2', 'engine 2'],
    ]);
  });

  it('let go of what they keep of the memory', async () => {
    const bindings = await load();
    const { DELETE: view, GET: get, forget, initSync } = bindings('engine', 'queue');
    initSync({ module: 'module' });
    get();

    expect(view()).toBe('view of module');

    forget();

    expect(view()).toBeNull();
  });
});
