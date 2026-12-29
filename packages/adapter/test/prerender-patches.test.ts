import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { hangingInputAbortPatch } from '../src/patches/hanging-input-abort.ts';
import { instrumentationRegistrationPatch } from '../src/patches/instrumentation-registration.ts';
import { taskTimersPatch } from '../src/patches/task-timers.ts';
import type { PatchContext } from '../src/patches/types.ts';

/**
 * Rewrites of the runtimes that prerender and prepare a route, in each shape Next.js has written them:
 * the installed releases read from their package, and the ones not installed as what they compile to.
 */

const require = createRequire(import.meta.url);
const NEXT = path.dirname(require.resolve('next/package.json'));
const NEXT_16_4 = path.dirname(require.resolve('next-16-4-5/package.json'));
const SCHEDULER = 'globalThis[Symbol.for("arkor.task-timer")]??';
const WARNING =
  'console.warn("Next.js cannot guarantee that Cache Components will run as expected due to the current runtime\'s implementation of `setTimeout()`.\\nPlease report a github issue here: https://github.com/vercel/next.js/issues/new/")';

const context: PatchContext = {
  projectDir: '/project',
  distDir: '/project/.next',
  chunks: [],
  instrumentation: undefined,
  wasm: [],
};

/** The hook's module as a route module loads it, ahead of the call that registers it. */
const HOOK_LOADED =
  'let{ensureInstrumentationRegistered:i}=await Promise.resolve().then(a.t.bind(a,"../lib/router-utils/instrumentation-globals.external.js",23));';

/** The canaries' loop over a prerender's tasks, arming each with `timer`. */
const taskLoop = (timer: string): string =>
  `for(let t=0;t<e.length;t++){let r=${timer}(h,0,e[t],t);if(o.push(r),i)"_idleStart"in r}`;

const runtimeFile = (name: string, root = NEXT): string =>
  path.join(root, 'dist/compiled/next-server', `${name}.runtime.prod.js`);

describe('the tasks of a prerender', () => {
  it.each(['app-page', 'app-page-turbo', 'app-page-experimental'])(
    'hands the timers of %s to the scheduler',
    (name) => {
      const file = runtimeFile(name);
      const { contents, edits } = taskTimersPatch.apply(readFileSync(file, 'utf8'), file, context);

      expect(edits).toBe(2);
      expect(contents.split(`(${SCHEDULER}setTimeout)(`)).toHaveLength(2);
    },
  );

  it.each(['app-route', 'app-route-turbo', 'app-route-experimental'])(
    'hands the timers of %s to it, and the deadline of a body that has to come after them',
    (name) => {
      const file = runtimeFile(name);
      const { contents, edits } = taskTimersPatch.apply(readFileSync(file, 'utf8'), file, context);

      expect(edits).toBe(3);
      expect(contents.split(`(${SCHEDULER}setTimeout)(`)).toHaveLength(2);
      expect(contents).toMatch(
        /\w=\(globalThis\[Symbol\.for\("arkor\.task-timer"\)\]\?\?[\w$]+\.unpatchedSetImmediate\)\(\(\)=>\{try\{/u,
      );
    },
  );

  it('knows a route runtime by a Windows path too', () => {
    const windows = String.raw`C:\app\node_modules\next\dist\compiled\next-server\app-route.runtime.prod.js`;
    const edits = (root?: string): number => {
      return taskTimersPatch.apply(
        readFileSync(runtimeFile('app-route', root), 'utf8'),
        windows,
        context,
      ).edits;
    };

    expect(edits()).toBe(3);
    expect(edits(NEXT_16_4)).toBe(0);
  });

  it('refuses a route runtime whose timers it found and whose deadline it did not', () => {
    const file = runtimeFile('app-route');
    const source = readFileSync(file, 'utf8').replaceAll('.unpatchedSetImmediate)', '.other)');

    expect(() => taskTimersPatch.apply(source, file, context)).toThrow(/deadline/u);
  });

  it('leaves a route runtime that schedules no group as it is, and refuses such a page runtime', () => {
    const file = runtimeFile('app-route', NEXT_16_4);
    const source = readFileSync(file, 'utf8');

    expect(taskTimersPatch.apply(source, file, context)).toMatchObject({
      contents: source,
      edits: 0,
    });
    expect(() => taskTimersPatch.apply(source, runtimeFile('app-page'), context)).toThrow(
      /timer of a task group/u,
    );
  });

  it('takes the one loop the 16.6 canaries arm every timer in, and no other timer', () => {
    const other = 'let t=setTimeout(()=>e(null),0);';
    const hooked = `(${SCHEDULER}setTimeout)`;
    const { contents, edits } = taskTimersPatch.apply(
      `${other}${taskLoop('setTimeout')}${WARNING}`,
      runtimeFile('app-page'),
      context,
    );

    expect(edits).toBe(2);
    expect(contents).toBe(`${other}${taskLoop(hooked)}void 0`);
  });
});

describe('the registration of the instrumentation hook', () => {
  it('is waited for where 16.2 drops it', () => {
    const { contents, edits } = instrumentationRegistrationPatch.apply(
      `${HOOK_LOADED}i(o,this.distDir)}let h=1;`,
      runtimeFile('app-route'),
      context,
    );

    expect(edits).toBe(1);
    expect(contents).toBe(`${HOOK_LOADED}await i(o,this.distDir)}let h=1;`);
  });

  it.each([
    { label: 'the installed release', root: NEXT },
    { label: '16.4', root: NEXT_16_4 },
  ])('is left to Next.js where it waits itself: $label', ({ root }) => {
    for (const name of ['app-page', 'app-route', 'pages', 'pages-api']) {
      const file = runtimeFile(name, root);
      const source = readFileSync(file, 'utf8');

      expect(instrumentationRegistrationPatch.apply(source, file, context)).toMatchObject({
        contents: source,
        edits: 0,
      });
    }
  });

  it('is refused where neither is found', () => {
    const source = `${HOOK_LOADED}later(()=>i(o,this.distDir));`;

    expect(() =>
      instrumentationRegistrationPatch.apply(source, runtimeFile('pages'), context),
    ).toThrow(/registration of the instrumentation hook/u);
  });
});

describe('the last wait for a cached function’s input', () => {
  /** As a 16.2 chunk holds it: the second wait right behind its `else`, a parenthesis its first character. */
  it('stays a call where a minifier left nothing between it and its else', () => {
    const tick = '(0,p.scheduleOnNextTick)';
    const source = `e.inputReady().then(f);if(r)r.waitForStage(s).then(()=>${tick}(()=>b.abort()));else${tick}(()=>b.abort());`;
    const { contents, edits } = hangingInputAbortPatch.apply(
      source,
      '/project/.next/server/chunks/ssr/page.js',
      context,
    );

    expect(edits).toBe(1);
    expect(contents).toContain('else setTimeout(()=>b.abort(),0);');
    expect(contents).not.toContain('elsesetTimeout');
  });

  /** As a 16.5 chunk holds Next.js's ES modules without a minifier, `noop` the stage's rejection. */
  it('is read where the chunk names the module it takes the scheduler from in full', () => {
    const tick = '(0, __TURBOPACK__imported__module__80550__["scheduleOnNextTick"])';
    const source = [
      'workUnitStore.cacheSignal.inputReady().then(()=>{ controller.abort(); });',
      'if (staged && staged.finalStage !== null) {',
      `    staged.waitForStage(staged.finalStage).then(()=>${tick}(()=>controller.abort()), noop);`,
      '} else {',
      `    ${tick}(()=>controller.abort());`,
      '}',
    ].join('\n');
    const { contents, edits } = hangingInputAbortPatch.apply(
      source,
      '/project/.next/server/chunks/ssr/page.js',
      context,
    );

    expect(edits).toBe(1);
    expect(contents.split('setTimeout(()=>controller.abort(),0)')).toHaveLength(3);
    expect(contents).not.toContain('scheduleOnNextTick');
  });
});
