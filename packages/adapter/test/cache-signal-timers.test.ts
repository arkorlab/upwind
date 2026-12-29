import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { runInNewContext } from 'node:vm';

import { afterEach, describe, expect, it } from 'vitest';

import { cacheSignalTimersPatch } from '../src/patches/cache-signal-timers.ts';
import type { PatchContext } from '../src/patches/types.ts';

/**
 * Next.js's `CacheSignal` as a Function runs it, evaluated from the installed release's own source.
 *
 * One signal lasts as long as the isolate, and tells the signal of each render under way of every
 * module that loads. A render whose request has ended resolves no promise, so what it was to do as
 * one resolved — take its signal off that list — it never does.
 */

const require = createRequire(import.meta.url);
const NEXT = path.dirname(require.resolve('next/package.json'));
const NEXT_16_4 = path.dirname(require.resolve('next-16-4-5/package.json'));
const SOURCE = path.join(NEXT, 'dist/server/app-render/cache-signal.js');
const CLIENT_LEFT = Symbol.for('arkor.client-left');
/** Rounds of the wait for a render's immediates, past which they are taken to never run. */
const ROUNDS_WAITED = 100;

const context: PatchContext = {
  projectDir: '/project',
  distDir: '/project/.next',
  chunks: [],
  instrumentation: undefined,
  wasm: [],
};

/** What a test asks of the signal, private members of Next.js's own class among it. */
interface Signal {
  beginRead(): void;
  endRead(): void;
  cacheReady(): Promise<void>;
  hasPendingReads(): boolean;
  subscribeToReads(subscriber: Signal): () => void;
}

/** What a signal asks its render's tracker of immediates (`ImmediateTracker`). */
interface Tracker {
  readonly sentinel: Readonly<Record<string, unknown>>;
  hasPendingImmediates(): boolean;
}

function patched(file: string): { readonly contents: string; readonly edits: number } {
  return cacheSignalTimersPatch.apply(readFileSync(file, 'utf8'), file, context);
}

type SignalClass = new (tracker: Tracker | null) => Signal;

/** What Next.js's own module finds in the global scope of a Function, and what it exports. */
const isolate = {
  exports: {} as { readonly CacheSignal: SignalClass },
  require: createRequire(SOURCE),
  process,
  queueMicrotask,
  setImmediate,
  clearImmediate,
  setTimeout,
  clearTimeout,
};

/** The class, of Next.js's own CommonJS module as the patch leaves it. */
function signalClass(): SignalClass {
  // eslint-disable-next-line sonarjs/code-eval -- evaluates one module of the installed Next.js
  runInNewContext(patched(SOURCE).contents, isolate);
  return isolate.exports.CacheSignal;
}

const CacheSignal = signalClass();

/** Load a module, as a later request does: every signal still on the list hears of it. */
function loadModule(modules: Signal): void {
  modules.beginRead();
  modules.endRead();
}

/** Whether `modules` still tells `render` of a module that loads. */
function isTold(modules: Signal, render: Signal): boolean {
  modules.beginRead();
  const told = render.hasPendingReads();
  modules.endRead();
  return told;
}

async function pause(delayMs: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

describe('the renders told of every module that loads', () => {
  afterEach(() => {
    Reflect.deleteProperty(isolate, CLIENT_LEFT);
  });

  it('are without one whose client left, from then on', () => {
    const leaving: (() => void)[] = [];
    Reflect.set(isolate, CLIENT_LEFT, (task: () => void) => {
      leaving.push(task);
    });
    const modules = new CacheSignal(null);
    const render = new CacheSignal(null);
    modules.subscribeToReads(render);
    const before = isTold(modules, render);
    for (const leave of leaving) leave();

    expect(before).toBe(true);
    expect(isTold(modules, render)).toBe(false);
  });

  it('are without one whose request ended, once it has been told that nothing loads', async () => {
    const modules = new CacheSignal(null);
    const render = new CacheSignal(null);
    // Its promise is nobody's to wait on any more, and what was to follow it never runs.
    modules.subscribeToReads(render);
    loadModule(modules);
    await pause(50);

    expect(isTold(modules, render)).toBe(false);
  });

  it('are without one whose immediates never run, however short the requests that wait on it', async () => {
    const modules = new CacheSignal(null);
    const sentinel = {};
    const render = new CacheSignal({ sentinel, hasPendingImmediates: () => true });
    modules.subscribeToReads(render);
    loadModule(modules);
    await pause(5);
    const early = isTold(modules, render);
    // Each wait is called off by the module after it, as one ends with the request that began it.
    for (let request = 0; request < ROUNDS_WAITED; request += 1) {
      loadModule(modules);
      await pause(5);
    }

    expect(early).toBe(true);
    expect(isTold(modules, render)).toBe(false);
  });

  it('keep one whose immediates still run, for as long as they do', async () => {
    const work = { left: ROUNDS_WAITED * 2, ready: false };
    const modules = new CacheSignal(null);
    const render = new CacheSignal({
      // A new one each time it is asked for: what was queued before has run.
      get sentinel() {
        return {};
      },
      hasPendingImmediates: () => {
        work.left -= 1;
        return work.left > 0;
      },
    });
    modules.subscribeToReads(render);
    const ready = (async () => {
      await render.cacheReady();
      work.ready = true;
    })();
    loadModule(modules);
    while (work.left > ROUNDS_WAITED / 2) {
      await pause(5);
    }
    const early = work.ready;
    await ready;

    expect(early).toBe(false);
    expect(work.left).toBeLessThanOrEqual(0);
  });

  it.each([
    { label: 'the installed release', root: NEXT },
    { label: '16.4', root: NEXT_16_4 },
  ])('are kept so in every compiled runtime that has the signal: $label', ({ root }) => {
    for (const name of ['app-page', 'app-page-turbo', 'app-route', 'app-route-turbo']) {
      const file = path.join(root, 'dist/compiled/next-server', `${name}.runtime.prod.js`);
      const { contents, edits } = patched(file);

      expect(edits).toBe(2);
      expect(contents).toMatch(
        /subscribedSignals\.add\((?<name>[\w$]+)\), ?__arkorSubscribed\(this, ?\k<name>\)/u,
      );
    }
  });
});
