import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { rolldown } from 'rolldown';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { stubPlugin } from '../src/patches/rolldown.ts';
import { isVmTheSdks } from '../src/workflow-vm.ts';

/** What Turbopack writes for the external, and what asks for it: the SDK, and a template engine. */
const EXTERNAL = '81543,(a,b,c)=>{b.exports=a.x("node:vm",()=>require("node:vm"))}';
const REGISTRY =
  'a=>{"use strict";var b=a.i(81543);a.s(["r",0,n=>new b.Script("globalThis.__private_workflows?.get("+n+")")])}';
const CACHE =
  '92224,a=>{"use strict";var b=a.i(81543);let c=k("@workflow/core//vmScriptCache",1);a.s(["c",0,(d,e)=>new b.Script(d,{filename:e})])}';
const CONTEXT =
  '7068,a=>{"use strict";var b=a.i(81543);a.s(["x",0,()=>{if(d)throw TypeError("crypto.subtle.digest does not accept SharedArrayBuffer-backed views");return(0,b.createContext)()}])}';
const TEMPLATES = '555,(a,b,c)=>{let d=a.r(81543);b.exports=e=>new d.Script(e).runInThisContext()}';

/** Webpack's table, in the file of a route or in a chunk. */
function webpack(table: string): string {
  return `(()=>{var a={};a.id=474,a.modules={${table}};var b=require("../webpack-runtime.js");b.C(a);module.exports=b.X(0,[140],()=>b(b.s=81245))})();`;
}

const SDK_IN_WEBPACK =
  '81245:(a,b,c)=>{"use strict";let d=require("node:vm");c.d(b,{r:()=>e});let e=n=>new d.Script("globalThis.__private_workflows?.get("+n+")")}';

describe('whose `node:vm` a Function has', () => {
  let directory: string;

  beforeEach(async () => {
    const temporary = await mkdtemp(path.join(tmpdir(), 'upwind-workflow-vm-'));
    directory = await realpath(temporary);
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  /** The files a build compiled, each with this in it, under the names a build gives them. */
  async function compiled(files: Readonly<Record<string, string>>): Promise<string[]> {
    const written = Object.entries(files).map(async ([name, code]) => {
      const file = path.join(directory, '.next/server', name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, code);
      return file;
    });
    return Promise.all(written);
  }

  it.each([
    [
      'made one module by Turbopack',
      { 'chunks/a.js': `module.exports=[29868,37522,${REGISTRY},${EXTERNAL}];` },
    ],
    [
      'in modules of their own, in other chunks than the one that has it',
      {
        'chunks/a.js': `module.exports=[29868,${REGISTRY},${CACHE}];`,
        'chunks/b.js': `module.exports=[${CONTEXT}];`,
        'chunks/c.js': `module.exports=[${EXTERNAL}];`,
      },
    ],
    [
      'in the strict part of a chunk',
      {
        'chunks/a.js': `module.exports=[(()=>{"use strict";return[29868,${REGISTRY}]})(),${EXTERNAL}];`,
      },
    ],
    [
      'in a chunk Turbopack was told not to minify',
      {
        'chunks/a.js': `module.exports = [
"[externals]/node:vm [external] (node:vm, cjs)", ((__turbopack_context__, module, exports) => {
const mod = __turbopack_context__.x("node:vm", () => require("node:vm"));
module.exports = mod;
}),
"[project]/node_modules/@workflow/core/dist/workflow.js [instrumentation] (ecmascript)", ((__turbopack_context__) => {
"use strict";
var vm = __turbopack_context__.i("[externals]/node:vm [external] (node:vm, cjs)");
const code = (name) => new vm.Script("globalThis.__private_workflows?.get(" + name + ")");
}),
];`,
      },
    ],
    [
      'made one module by webpack, with the require in it',
      { 'app/runs/route.js': webpack(SDK_IN_WEBPACK) },
    ],
    [
      'beside the module webpack made of the require',
      {
        'chunks/140.js': `exports.id=140,exports.modules={73024:a=>{"use strict";a.exports=require("node:vm")}};`,
        'instrumentation.js': webpack(SDK_IN_WEBPACK.replace('require("node:vm")', 'c(73024)')),
      },
    ],
  ])("is the SDK's, with its modules %s", async (_, files) => {
    await expect(isVmTheSdks(await compiled(files))).resolves.toBe(true);
  });

  it.each([
    [
      'another module asks for it in the same chunk',
      { 'chunks/a.js': `module.exports=[29868,${REGISTRY},${TEMPLATES},${EXTERNAL}];` },
    ],
    [
      'another module asks for it in another chunk',
      {
        'chunks/a.js': `module.exports=[29868,${REGISTRY},${EXTERNAL}];`,
        'chunks/b.js': `module.exports=[${TEMPLATES}];`,
      },
    ],
    [
      'the project has it as another module as well',
      {
        'chunks/a.js': `module.exports=[29868,${REGISTRY},${EXTERNAL}];`,
        'chunks/b.js': `module.exports=[${TEMPLATES},${EXTERNAL}];`.replaceAll('81543', '4242'),
      },
    ],
    [
      'another module of webpack’s has the require in it',
      {
        'app/runs/route.js': webpack(
          `${SDK_IN_WEBPACK},555:(a,b,c)=>{let d=require("vm");a.exports=e=>d.runInThisContext(e)}`,
        ),
      },
    ],
    [
      'it is required outside of the table',
      { 'chunks/a.js': `require("node:vm");module.exports=[29868,${REGISTRY},${EXTERNAL}];` },
    ],
    ['nothing is seen to ask for it', { 'chunks/a.js': `module.exports=[${EXTERNAL}];` }],
    ['nothing requires it', { 'chunks/a.js': 'module.exports=[1,a=>{a.v("node:vm")}];' }],
  ])("is not the SDK's alone where %s", async (_, files) => {
    await expect(isVmTheSdks(await compiled(files))).resolves.toBe(false);
  });

  /** What a Function's bundle leaves of the import: whether it was stubbed, and the code. */
  async function bundled(files: Readonly<Record<string, string>>) {
    const stubbed: string[] = [];
    const written = await compiled(files);
    const [entry = ''] = written;
    await using build = await rolldown({
      input: entry,
      external: '../webpack-runtime.js',
      platform: 'node',
      logLevel: 'silent',
      plugins: [
        stubPlugin(
          (specifier) => {
            stubbed.push(specifier);
          },
          { isVmTheSdks: async () => isVmTheSdks(written) },
        ),
      ],
    });
    const { output } = await build.generate({ format: 'cjs' });
    return { stubbed, code: output[0].code };
  }

  it('is answered in a chunk, and in the file webpack writes for the instrumentation hook', async () => {
    const chunk = await bundled({
      'chunks/a.js': `module.exports=[29868,${REGISTRY},${EXTERNAL}];`,
    });
    const hook = await bundled({ 'instrumentation.js': webpack(SDK_IN_WEBPACK) });

    expect(chunk.stubbed).toStrictEqual(['node:vm']);
    expect(chunk.code).not.toContain('require("node:vm")');
    expect(chunk.code).toContain('cannot run on workerd');
    expect(hook.stubbed).toStrictEqual(['node:vm']);
  });

  it('is left for the audit to refuse where another module asks for it', async () => {
    const { stubbed, code } = await bundled({
      'chunks/a.js': `module.exports=[29868,${REGISTRY},${TEMPLATES},${EXTERNAL}];`,
    });

    expect(stubbed).toStrictEqual([]);
    expect(code).toContain('require("node:vm")');
  });
});
