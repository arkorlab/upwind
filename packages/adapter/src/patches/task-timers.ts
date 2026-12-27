import { occurrencesOf, type Patch, Rewrite } from './types.ts';

/**
 * The compiled page and route runtimes (`app-page*.runtime.prod.js`, `app-route*.runtime.prod.js`)
 * run a prerender as a sequence of tasks: `setTimeout(…, 0)` timers whose
 * `_idleStart` it aligns so that Node.js fires them in one timers phase, with React's
 * `setImmediate` work drained between them by Next.js's own patch of `setImmediate` and
 * `process.nextTick`. workerd has neither timer phases nor a `nextTick` queue of its own: the
 * timers fire before the immediates scheduled between them, the render is aborted before React
 * has emitted anything, and a static render never completes — it hangs when what it produced
 * is decoded.
 *
 * The timers of such a group are handed to the runtime's scheduler instead
 * (`Symbol.for('arkor.task-timer')`, `packages/runtime/src/tasks.ts`), which runs each
 * once the immediates scheduled before it — those they scheduled included — have run. Where
 * the runtime installs none (`next build` itself, under Node.js), `setTimeout` stays.
 *
 * Next.js's warning that it "cannot guarantee that Cache Components will run as expected" is
 * its check that nothing ran between two timers of a group, which is exactly what the scheduler
 * makes happen; it is silenced.
 *
 * A Route Handler's prerender is such a sequence from 16.5 on. Before that it kept its order with
 * immediates alone, and its runtime has no timer to hand over and is left as it is; the page runtime
 * has always had one, and is refused without it.
 *
 * That prerender also gives the handler's body a deadline: an immediate, scheduled while the first
 * task runs and expected after the last, since Node.js runs a whole timers phase before its
 * immediates. The scheduler runs a task only once every immediate before it has run, so the deadline
 * would pass before the second task, which then takes a finished body for an aborted one. It is
 * handed to the scheduler as well, as a task behind the group's own.
 *
 * Next.js has written the group in two shapes. Through 16.5 a function hands out the timers one by
 * one, and refuses to once the group has run. The 16.6 canaries have `scheduleSequentialTasks`, which
 * is given every task at once and arms a timer for each in one loop. They compile two more schedulers
 * beside that one, on immediates and on a `MessageChannel`, that nothing reaches in a Function:
 * Next.js's own server is what sets the variable that picks one (`__NEXT_SEQUENTIAL_TASK_SCHEDULING`),
 * and without it the timers are what runs.
 */

const NAME = 'task-timers';
// eslint-disable-next-line require-unicode-regexp -- a bundler filter: a Go regular expression
const TARGET = /next-server\/app-(?:page|route)(?:-turbo)?(?:-experimental)?\.runtime\.prod\.js$/;
const NATIVE_TIMER = 'setTimeout(';
const HOOKED_TIMER = '(globalThis[Symbol.for("arkor.task-timer")]??setTimeout)(';
/** The one `setTimeout` of a timer group, in each shape, up to and with the call's parenthesis. */
const GROUP_TIMERS = [
  // Right after the guard against scheduling into a spent group.
  /Cannot schedule more timers into a group that already executed"[^;]*;let \w+=setTimeout\(/gu,
  // In the loop over the tasks: the callback, no delay, the task and its index.
  /let [\w$]+=setTimeout\((?=[\w$]+,0,[\w$]+\[(?<index>[\w$]+)\],\k<index>\))/gu,
] as const;
/** The immediate that ends the wait for a Route Handler's body, up to and with its call's `try`. */
const BODY_DEADLINE =
  /\(0,(?<timers>[\w$]+)\.unpatchedSetImmediate\)(?=\(\(\)=>\{try\{\(0,\k<timers>\.DANGEROUSLY_runPendingImmediatesAfterCurrentTask\)\(\),)/gu;
const WARNING =
  'console.warn("Next.js cannot guarantee that Cache Components will run as expected due to the current runtime\'s implementation of `setTimeout()`.\\nPlease report a github issue here: https://github.com/vercel/next.js/issues/new/")';
const LEFTOVERS = [
  /Cannot schedule more timers into a group that already executed"[^;]*;let \w+=setTimeout\(/u,
  /let [\w$]+=setTimeout\([\w$]+,0,[\w$]+\[(?<index>[\w$]+)\],\k<index>\)/u,
  "due to the current runtime's implementation of `setTimeout()`",
];
/** What aligns a group's timers: a runtime that mentions it nowhere schedules no group. */
const ALIGNED = '_idleStart';
/** Asked of a path as the bundler gives it, which on Windows separates with `\`. */
const ROUTE_RUNTIME = /[/\\]app-route[\w-]*\.runtime\.prod\.js$/u;

export const taskTimersPatch: Patch = {
  name: NAME,
  target: TARGET,
  // The compiled page and route runtimes, which are the only places `TARGET` names.
  reaches: ['server-runtime'],
  apply(source, file) {
    const isRoute = ROUTE_RUNTIME.test(file);
    if (isRoute && !source.includes(ALIGNED)) {
      return { contents: source, edits: 0, notes: ['schedules no task group'] };
    }
    const timer = GROUP_TIMERS.find((shape) => occurrencesOf(source, shape) > 0) ?? GROUP_TIMERS[0];
    const group = new Rewrite(NAME, file, source)
      .replace(
        timer,
        (match) => `${match.slice(0, -NATIVE_TIMER.length)}${HOOKED_TIMER}`,
        1,
        'the timer of a task group',
      )
      .replace(WARNING, 'void 0', 1, 'the warning about setTimeout');
    const result = (isRoute ? hookBodyDeadline(group) : group).forbid(
      LEFTOVERS,
      'a native task timer',
    );
    return { contents: result.contents, edits: result.edits, notes: [] };
  },
};

function hookBodyDeadline(rewrite: Rewrite): Rewrite {
  return rewrite.replace(
    BODY_DEADLINE,
    (match) =>
      `(globalThis[Symbol.for("arkor.task-timer")]??${match.slice('(0,'.length, -')'.length)})`,
    1,
    "the deadline of a Route Handler's body",
  );
}
