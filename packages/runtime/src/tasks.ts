/**
 * The task boundaries Next.js's prerenders count on, on a runtime without Node.js's event loop.
 *
 * With `cacheComponents`, a prerender is a sequence of tasks — `setTimeout(…, 0)` timers Next.js
 * aligns so that Node.js fires them in one timers phase — between which React's `setImmediate`
 * work is drained by Next.js's patch of `setImmediate` and `process.nextTick`. workerd runs
 * timers and immediates in one queue, in the order they were scheduled, and its `nextTick` is
 * a microtask: the drain finds nothing, the next timer fires before React has done anything,
 * and the render is aborted empty. The adapter hands the timers of such a group to this
 * scheduler (`task-timers` patch), which runs each once every immediate scheduled before it —
 * those they scheduled included — has run: what a task boundary means under Node.js. With it in
 * place a task captures none of them either (`fast-immediates` patch): what Next.js captures it
 * runs a `nextTick` into the task, which here is two microtasks rather than the end of them.
 *
 * Installed before any of Next.js is evaluated, since Next.js takes `setImmediate` as it finds
 * it then: the one counted here.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { promisify } from 'node:util';

export const TASK_TIMER = Symbol.for('arkor.task-timer');
/**
 * Where what Next.js keeps for the whole isolate asks to hear that a render's client has left
 * (`cache-signal-timers` patch): the render's own promises end with its request, unresolved.
 */
export const CLIENT_LEFT = Symbol.for('arkor.client-left');

type Callback = (...args: unknown[]) => void;

/** What the group is handed back: it reads and writes `_idleStart` as it would on a Node.js timer. */
interface TaskTimer {
  _idleStart: number;
}

interface Task extends TaskTimer {
  readonly callback: Callback;
  readonly args: readonly unknown[];
  due: boolean;
  cleared: boolean;
}

type ImmediateHandle = ReturnType<typeof setImmediate>;
type Schedule = (callback: Callback, ...args: unknown[]) => ImmediateHandle;

/** What the promise form of an immediate is given beside its value; `ref` means nothing here. */
interface ImmediateOptions {
  readonly signal?: AbortSignal | undefined;
}
export interface TaskScheduler {
  readonly taskTimer: (callback: Callback, delayMs: number, ...args: unknown[]) => TaskTimer;
  /** The immediates scheduled and not yet run. */
  readonly pendingImmediates: () => number;
}

/** The platform's own timer functions, called as plain functions: workerd refuses any other receiver. */
const native = {
  setImmediate: globalThis.setImmediate,
  clearImmediate: globalThis.clearImmediate,
  clearTimeout: globalThis.clearTimeout,
};

class TaskScope {
  readonly #pending = new Set<ImmediateHandle>();
  readonly #queue: Task[] = [];
  #pumpHandle: ImmediateHandle | undefined;
  /** Aborts as the client this render is for leaves; none for a render of no client's. */
  readonly #client: AbortSignal | undefined;

  /** Run `task` as the client leaves the render this is for: never, where that is for no client. */
  readonly whenClientLeaves = (task: () => void): void => {
    if (this.#client?.aborted === true) {
      task();
      return;
    }
    this.#client?.addEventListener('abort', task, { once: true });
  };

  readonly taskTimer = (callback: Callback, delayMs: number, ...args: unknown[]): TaskTimer => {
    const task: Task = { callback, args, due: false, cleared: false, _idleStart: 0 };
    this.#queue.push(task);
    setTimeout(() => {
      task.due = true;
      // Whatever is at the head, not only this task: the head may have come due while a pump was
      // armed by a request that has since ended, and then nothing else is coming to move it.
      // `#pump` decides for itself whether anything may run.
      this.#pump();
    }, delayMs);
    return task;
  };

  readonly pendingImmediates = (): number => this.#pending.size;

  readonly setImmediate = (callback: Callback, ...args: unknown[]): ImmediateHandle => {
    const { setImmediate } = native;
    const handle: ImmediateHandle = setImmediate(
      (...inner: unknown[]) => {
        if (this.#pending.delete(handle)) {
          callback(...inner);
        }
      },
      ...args,
    );
    this.#pending.add(handle);
    return handle;
  };

  readonly clearImmediate = (handle: ImmediateHandle): void => {
    this.#pending.delete(handle);
  };

  readonly clearTask = (handle: Task): void => {
    handle.cleared = true;
  };

  constructor(client?: AbortSignal) {
    this.#client = client;
  }

  /**
   * Arm the pump, replacing whatever was armed before.
   *
   * A boolean would be enough if every immediate ran, and one does not: workerd cancels the
   * immediates of a request that has finished, and a cancelled one never runs its callback. A
   * marker only that callback clears therefore stays set for good once its request is over, and
   * on the scope requests share (`#scope`) that leaves the queue with nothing to pump it — a
   * later task waits on no timer and no I/O, which workerd ends as a Function that "had hung and
   * would never generate a response". Arming by handle instead lets the next request arm its own,
   * and the two other halves of that liveness are here too: what was outstanding when a pump was
   * armed is dropped once that pump has run, since workerd runs immediates in the order they were
   * scheduled and one still outstanding then is one that was cancelled; and a task coming due
   * pumps whatever is at the head rather than only itself, since the head may be a task nothing
   * else will move.
   */
  #schedulePump(): void {
    const { setImmediate } = native;
    // Everything outstanding now is scheduled before this pump, and workerd runs immediates in
    // the order they were scheduled: each of these runs before the pump does, or never will.
    const armedOver = [...this.#pending];
    // The one armed before is left alone rather than cleared: its native handle belongs to the
    // request that scheduled it, and touching another request's I/O is itself an error. Its
    // callback, if it ever runs, finds it is no longer the armed one and does nothing.
    const handle: ImmediateHandle = setImmediate(() => {
      if (this.#pumpHandle !== handle) {
        return;
      }
      this.#pumpHandle = undefined;
      for (const outstanding of armedOver) {
        // Still outstanding, having been scheduled before a pump that has now run: its callback
        // was cancelled with the request that scheduled it and is not coming. Counting it would
        // hold every later task behind a turn that already happened.
        this.#pending.delete(outstanding);
      }
      this.#pump();
    });
    this.#pumpHandle = handle;
  }

  /** Run the first task, once it is due and nothing scheduled before it is still to run. */
  #pump(): void {
    while (this.#queue[0]?.cleared === true) {
      this.#queue.shift();
    }
    const next = this.#queue[0];
    if (next?.due !== true) {
      return;
    }
    if (this.#pending.size > 0) {
      this.#schedulePump();
      return;
    }
    this.#queue.shift();
    try {
      next.callback(...next.args);
    } finally {
      if (this.#queue.length > 0) {
        this.#schedulePump();
      }
    }
  }
}

/** Queues belong to the render that owns their native timers and I/O context. */
class Scheduler implements TaskScheduler {
  readonly #storage = new AsyncLocalStorage<TaskScope>();
  readonly #fallback = new TaskScope();
  readonly #immediates = new WeakMap<ImmediateHandle, TaskScope>();
  readonly #tasks = new WeakMap<TaskTimer, TaskScope>();

  readonly taskTimer = (callback: Callback, delayMs: number, ...args: unknown[]): TaskTimer => {
    const scope = this.#scope();
    const task = scope.taskTimer(callback, delayMs, ...args);
    this.#tasks.set(task, scope);
    return task;
  };

  readonly pendingImmediates = (): number => this.#scope().pendingImmediates();

  readonly whenClientLeaves = (task: () => void): void => {
    this.#scope().whenClientLeaves(task);
  };

  constructor() {
    type TimeoutHandle = Parameters<typeof globalThis.clearTimeout>[0];

    const { clearImmediate, clearTimeout } = native;
    const schedule: Schedule = (callback, ...args) => {
      const scope = this.#scope();
      const handle = scope.setImmediate(callback, ...args);
      this.#immediates.set(handle, scope);
      return handle;
    };
    // The promise form, which `util.promisify` takes off `setImmediate`, and which Next.js takes off
    // this one as it loads, for `node:timers/promises` while a task captures nothing: an immediate
    // of this scheduler's like any other, counted as one.
    Reflect.set(schedule, promisify.custom, (value?: unknown, options?: ImmediateOptions) =>
      promisedImmediate(schedule, value, options),
    );
    Reflect.set(globalThis, 'setImmediate', schedule);
    Reflect.set(globalThis, 'clearImmediate', (handle: ImmediateHandle) => {
      const scope = this.#immediates.get(handle);
      if (scope !== undefined) {
        // Next.js's shared import signal can cancel an immediate from another request. workerd
        // owns its native handle in that request's I/O context; only its callback may touch it.
        // Removing it here makes that callback a no-op without crossing the context boundary.
        scope.clearImmediate(handle);
        return;
      }
      // The deadline of a Route Handler's body is a task here (`task-timers` patch), and Next.js
      // cancels it as the immediate it takes it for.
      const task = handle as unknown as Task;
      const owner = typeof handle === 'object' ? this.#tasks.get(task) : undefined;
      if (owner !== undefined) {
        owner.clearTask(task);
        return;
      }
      clearImmediate(handle);
    });
    Reflect.set(globalThis, 'clearTimeout', (handle: TimeoutHandle | Task) => {
      const scope = typeof handle === 'object' ? this.#tasks.get(handle as Task) : undefined;
      if (scope !== undefined) {
        scope.clearTask(handle as Task);
        return;
      }
      clearTimeout(handle as TimeoutHandle);
    });
  }

  #scope(): TaskScope {
    return this.#storage.getStore() ?? this.#fallback;
  }

  run<T>(work: () => Promise<T>, client: AbortSignal | undefined): Promise<T> {
    return this.#storage.run(new TaskScope(client), work);
  }
}

/** Node.js's refusal of a promised timer whose signal was aborted: what it was aborted with, as the cause. */
class AbortError extends Error {
  override readonly name = 'AbortError';
  readonly code = 'ABORT_ERR';

  constructor(signal: AbortSignal) {
    super('The operation was aborted', { cause: signal.reason });
  }
}

/** An immediate as a promise of `value`, as `node:timers/promises` gives it: refused once `signal` aborts. */
function promisedImmediate(
  schedule: Schedule,
  value: unknown,
  options: ImmediateOptions | undefined,
): Promise<unknown> {
  const signal = options?.signal;
  if (signal?.aborted === true) {
    return Promise.reject(new AbortError(signal));
  }
  return new Promise((resolve, reject) => {
    const settle = (): void => {
      signal?.removeEventListener('abort', abort);
      resolve(value);
    };
    const handle = schedule(settle);
    function abort(this: AbortSignal): void {
      clearImmediate(handle);
      reject(new AbortError(this));
    }
    signal?.addEventListener('abort', abort, { once: true });
  });
}

const shared: { scheduler: Scheduler | undefined } = { scheduler: undefined };

/**
 * Keep a render's tasks out of other concurrent requests' native I/O contexts. `client` aborts as
 * the client it is for leaves; none is given for a render that goes on without one.
 */
export function runWithTaskScheduler<T>(work: () => Promise<T>, client?: AbortSignal): Promise<T> {
  return scheduler().run(work, client);
}

function scheduler(): Scheduler {
  if (shared.scheduler === undefined) {
    const installed = new Scheduler();
    Reflect.set(globalThis, TASK_TIMER, installed.taskTimer);
    Reflect.set(globalThis, CLIENT_LEFT, installed.whenClientLeaves);
    shared.scheduler = installed;
  }
  return shared.scheduler;
}

/** Put the scheduler in place, once per isolate, and hand it out. */
export function installTaskScheduler(): TaskScheduler {
  return scheduler();
}
