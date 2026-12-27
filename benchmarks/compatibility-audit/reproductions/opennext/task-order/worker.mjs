import { setTimeout as nodeTimeout } from 'node:timers';
const run = () =>
  new Promise((resolve) => {
    const seen = [];
    const timer = nodeTimeout(() => {
      // Next.js: queueMicrotask(() => process.nextTick(runCapturedImmediates)); beside it, a chain of ten microtasks, as an awaiting render makes.
      queueMicrotask(() => process.nextTick(() => seen.push('captured immediates')));
      let p = Promise.resolve();
      for (let i = 1; i <= 10; i++)
        p = p.then(() => {
          if (i === 1 || i === 10) seen.push(`microtask ${i} of 10`);
        });
      nodeTimeout(
        () =>
          resolve({
            idleStart: typeof timer === 'object' && '_idleStart' in timer,
            order: seen.join(' > '),
          }),
        10,
      );
    }, 0);
  });
export const answer = () => run();
export default {
  async fetch() {
    return Response.json(await run());
  },
};
