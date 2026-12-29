import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  type Answer,
  PIPELINES,
  REQUEST_TIMEOUT_MS,
  type RunningApplication,
  startApplication,
  wait,
} from './database-application.ts';

/**
 * An application that keeps the queues it runs its jobs in, one at a time each: GitHub's client has
 * a group of Bottleneck's, whichever client asks. What a request asks of them is three jobs, and
 * the most of them that were run at once is in its answer.
 */
const APPLICATION = `
import { EventEmitter } from 'node:events';

import Bottleneck from 'bottleneck';
import BottleneckInOne from 'bottleneck/es5.js';
import BottleneckLight from 'bottleneck/light.js';
import PQueue from 'p-queue';
import PQueue6 from 'p-queue-6';
import PQueue9 from 'p-queue-9';

const told = {};

function count(name) {
  return () => {
    told[name] = (told[name] ?? 0) + 1;
  };
}

function running(queue) {
  return { queue, add: (job) => queue.add(job) };
}

/** A listener that asks the queue it is told of, which is the request's own. */
function whatIsLeft(name, queue) {
  return () => {
    told[name + ':left'] = queue.size + queue.pending;
  };
}

const MAKE = {
  'p-queue'(name) {
    const queue = new PQueue({ concurrency: 3 });
    queue.concurrency = 1;
    queue.addEventListener('active', count(name));
    queue.addEventListener('idle', whatIsLeft(name, queue));
    return running(queue);
  },
  'p-queue-9'(name) {
    const queue = new PQueue9({ concurrency: 1, autoStart: false }).start();
    queue.on('active', count(name));
    queue.on('idle', whatIsLeft(name, queue));
    return running(queue);
  },
  'p-queue-6'(name) {
    const queue = new (PQueue6.default ?? PQueue6)({ concurrency: 1 });
    queue.on('active', count(name));
    return running(queue);
  },
  bottleneck(name) {
    const queue = new Bottleneck({ maxConcurrent: 3 });
    queue.updateSettings({ maxConcurrent: 1 });
    queue.on('done', count(name));
    return { queue, add: (job) => queue.schedule(job) };
  },
  'a-group'(name) {
    const group = new BottleneckLight.Group({ maxConcurrent: 3 });
    group.on('created', (limiter) => {
      limiter.updateSettings({ maxConcurrent: 1 });
      limiter.on('done', count(name));
    });
    return { add: (job) => group.key('writes').schedule(job) };
  },
  'a-chain'(name) {
    const one = new Bottleneck({ maxConcurrent: 1 });
    const limiter = new Bottleneck({ maxConcurrent: 3 }).chain(one);
    limiter.on('done', count(name));
    return { add: limiter.wrap((job) => job()) };
  },
  paused() {
    const queue = new PQueue({ concurrency: 1 });
    queue.pause();
    return running(queue);
  },
  keys() {
    return { queue: new Bottleneck.Group({ timeout: 50 }) };
  },
  retries() {
    const limiter = new Bottleneck({ maxConcurrent: 1 });
    limiter.on('failed', (_error, { retryCount }) => (retryCount === 0 ? 1 : undefined));
    return { add: (job) => limiter.schedule(job) };
  },
  batches() {
    const batcher = new Bottleneck.Batcher({ maxTime: 20 });
    batcher.on('batch', (batch) => ask('/batch/' + String(batch.length)));
    return { add: (job) => batcher.add(job) };
  },
  'counts-in-redis'() {
    const connection = new BottleneckInOne.IORedisConnection({ Redis, client: new Redis() });
    const group = new BottleneckInOne.Group({ connection, clearDatastore: true });
    return { add: (job) => group.key('writes').schedule(job) };
  },
};

const made = new Map();

/** The queue of a name: what makes it and, for one of a case's own, what else it is called. */
function kept(name) {
  if (!made.has(name)) made.set(name, MAKE[name.split(':')[0]](name));
  return made.get(name);
}

// Made before any request. Next.js evaluates a route in the first one, as the others are made.
kept('p-queue');
kept('bottleneck');

const request = () => globalThis[Symbol.for('@vercel/request-context')]?.get();

/** What Bottleneck's scripts answer a limiter that nothing is ahead of. */
const SCRIPTS = { register: [1, 0, null], submit: [0, 0, 1] };

/** A client of Redis, whose connection no request but the one that opened it can use. */
class Redis extends EventEmitter {
  status = 'ready';
  opened = request();
  duplicate() {
    return new Redis();
  }
  defineCommand(name) {
    this[name] = (keys, ...args) => {
      if (name === 'init' && args[keys + 2] === 1) count('cleared')();
      const own = this.opened === request();
      args.at(-1)(own ? null : new Error('the connection of another request'), SCRIPTS[name]);
    };
  }
  subscribe(_channel, subscribed) {
    subscribed();
  }
}

async function ask(pathname) {
  const answer = await fetch(new URL(pathname, __SERVER_URL__));
  return await answer.text();
}

const allThree = ({ add }, job) => Promise.all([add(job), add(job), add(job)]);

/** What a request does with a queue, and with a job that asks the server. */
const ROUTES = {
  leaving({ add }, job) {
    for (let count = 0; count < 3; count += 1) add(job);
    return 'answered';
  },
  async 'two-at-once'({ add, queue }, job) {
    await ask('/');
    if ('chain' in queue) {
      await queue.updateSettings({ maxConcurrent: 3 });
      queue.chain(new Bottleneck({ maxConcurrent: 2 }));
    } else {
      queue.concurrency = 2;
    }
    return await allThree({ add }, job);
  },
  async 'giving-up'({ add, queue }, job) {
    await add(job);
    queue.timeout = 1;
    return (await add(() => new Promise(() => {})).catch(() => undefined)) ?? 'given up';
  },
  async held({ add, queue }, job) {
    const said = [];
    add(async () => said.push(await job()));
    await queue.onIdle();
    return said;
  },
  pausing({ add, queue }, job) {
    for (let count = 0; count < 3; count += 1) add(job);
    queue.pause();
    setTimeout(() => queue.start(), 200);
    return 'answered';
  },
  async starting({ add, queue }, job) {
    const jobs = allThree({ add }, job);
    await ask('/');
    const waiting = queue.size;
    queue.start();
    return [waiting, ...(await jobs)];
  },
  async stopping({ add, queue }, job) {
    const { promise, resolve } = Promise.withResolvers();
    const said = add(() => {
      resolve();
      return job();
    });
    await promise;
    await queue.stop();
    return await said;
  },
  async 'listening-again'({ add, queue }, job, visit) {
    await add(job);
    queue.removeAllListeners();
    queue.on('done', count(visit));
    return await add(job);
  },
  keys({ queue }, _job, visit) {
    queue.key(visit);
    return queue.keys();
  },
  async 'asking-again'({ queue }, _job, visit) {
    const limiter = queue.key(visit);
    await scheduler.wait(100);
    queue.key('another');
    const isTheSame = queue.key(visit) === limiter;
    await queue.deleteKey(visit);
    return [isTheSame, queue.key(visit) === limiter];
  },
};

export async function route(pathname) {
  const [, asked, name, visit] = pathname.split('/');
  if (asked === 'told') return told[name];
  let failing = asked === 'failing-once';
  let running = 0;
  let most = 0;
  const job = async () => {
    if (failing) {
      failing = false;
      throw new Error('once');
    }
    running += 1;
    most = Math.max(most, running);
    const said = await ask(pathname);
    // It goes on until another is run beside it, or for a while where none is to be.
    const looks = asked === 'two-at-once' ? 100 : 1;
    for (let look = 0; most < 2 && look < looks; look += 1) await scheduler.wait(10);
    running -= 1;
    return said;
  };
  const said = await (ROUTES[asked] ?? allThree)(kept(name), job, visit);
  return { said, most };
}
`;

/** What runs the jobs of a request one at a time. */
const QUEUES = ['p-queue', 'p-queue-9', 'p-queue-6', 'bottleneck', 'a-group', 'a-chain'];

const ANSWER: Answer = { status: 200, body: { said: ['said', 'said', 'said'], most: 1 } };
const JOBS = 3;

/** Longer than a group of the application's keeps a key. */
const KEY_MS = 100;

/** How many visitors ask at once: enough for one's jobs to wait where another's are run. */
const AT_ONCE = 8;

describe.each(PIPELINES)(
  'queues an application keeps, in the %s',
  { timeout: REQUEST_TIMEOUT_MS },
  (pipeline) => {
    const heard: (string | undefined)[] = [];
    let release: (() => void) | undefined;
    const server = createServer((request, response) => {
      heard.push(request.url);
      const answer = (): void => {
        response.end('said');
      };
      if (request.url?.startsWith('/held/') === true) release = answer;
      else answer();
    });
    let application: RunningApplication;

    beforeAll(async () => {
      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', resolve);
      });
      const { port } = server.address() as AddressInfo;
      const packages = ['bottleneck', 'p-queue', 'p-queue-6', 'p-queue-9'];
      application = await startApplication(pipeline, {
        source: APPLICATION,
        drivers: Object.fromEntries(packages.map((name) => [name, name])),
        servers: { __SERVER_URL__: `http://127.0.0.1:${String(port)}` },
      });
    });

    afterAll(async () => {
      await application.close();
      await new Promise((resolve) => {
        server.close(resolve);
      });
    });

    /** What so many visitors are answered at once, and one who asks after them. */
    async function visits(pathname: string): Promise<Answer[]> {
      const atOnce = Array.from({ length: AT_ONCE }, () => application.get(pathname));
      return [...(await Promise.all(atOnce)), await application.get(pathname)];
    }

    function timesHeard(pathname: string): number {
      return heard.filter((asked) => asked === pathname).length;
    }

    it.each(QUEUES)('run the jobs of every visitor, and tell of each: %s', async (name) => {
      const answers = await visits(`/asking/${name}`);

      expect(answers).toStrictEqual(answers.map(() => ANSWER));
      await expect(application.get(`/told/${name}`)).resolves.toStrictEqual({
        status: 200,
        body: answers.length * JOBS,
      });
    });

    it.each(QUEUES)('run what a request has left to them as it is answered: %s', async (name) => {
      const pathname = `/leaving/${name}`;

      await expect(application.get(pathname)).resolves.toMatchObject({
        body: { said: 'answered' },
      });

      await wait(() => timesHeard(pathname) === JOBS, 'the jobs that were left');
    });

    it.each(['p-queue', 'p-queue-9', 'p-queue-6'])(
      'run what they are left with once a request has them go on: %s',
      async (name) => {
        const pathname = `/pausing/${name}`;

        await expect(application.get(pathname)).resolves.toMatchObject({ status: 200 });

        await wait(() => timesHeard(pathname) === JOBS, 'the jobs that were left');
      },
    );

    it.each(['p-queue', 'p-queue-9', 'p-queue-6'])(
      'are done, for the request they are made in, once its own jobs are: %s',
      async (name) => {
        const held = application.get(`/held/${name}:held`);
        await wait(() => release !== undefined, 'the job of the first request');
        const others = await visits(`/asking/${name}:held`);
        release?.();
        release = undefined;

        expect(others).toStrictEqual(others.map(() => ANSWER));
        await expect(held).resolves.toStrictEqual({
          status: 200,
          body: { said: ['said'], most: 1 },
        });
      },
    );

    it.each(['p-queue', 'p-queue-9', 'p-queue-6', 'bottleneck'])(
      'run as many jobs at once as a request says, for itself: %s',
      async (name) => {
        const answers = await visits(`/two-at-once/${name}:two`);

        expect(answers).toStrictEqual(
          answers.map(() => ({ ...ANSWER, body: { said: ['said', 'said', 'said'], most: 2 } })),
        );
        await expect(application.get(`/asking/${name}:two`)).resolves.toStrictEqual(ANSWER);
      },
    );

    it.each(['p-queue', 'p-queue-9', 'p-queue-6'])(
      'give a job up as soon as a request says, for itself: %s',
      async (name) => {
        const answers = await visits(`/giving-up/${name}:giving-up`);

        expect(answers).toStrictEqual(
          answers.map(() => ({ status: 200, body: { said: 'given up', most: 1 } })),
        );
        await expect(application.get(`/asking/${name}:giving-up`)).resolves.toStrictEqual(ANSWER);
      },
    );

    it('stop for each request that stops them, once its jobs are done', async () => {
      const answers = await visits('/stopping/bottleneck:stopping');

      expect(answers).toStrictEqual(
        answers.map(() => ({ status: 200, body: { said: 'said', most: 1 } })),
      );
    });

    it('wait where the application has them paused, until a request starts them', async () => {
      await expect(application.get('/starting/paused')).resolves.toStrictEqual({
        ...ANSWER,
        body: { said: [JOBS, 'said', 'said', 'said'], most: 1 },
      });

      const answers = await visits('/asking/paused');

      expect(answers).toStrictEqual(answers.map(() => ANSWER));
    });

    it('tell the listeners they have been given in place of others', async () => {
      const name = 'bottleneck:listening';
      for (const visit of ['first', 'second']) {
        await application.get(`/listening-again/${name}/${visit}`);
      }

      const told = [name, 'first', 'second'].map((asked) => application.get(`/told/${asked}`));

      // Each request has a job done before it puts its listener in place of the one there is.
      expect((await Promise.all(told)).map(({ body }) => body)).toStrictEqual([1, 2, 1]);
    });

    it('forget a key that nobody has asked a group for in its time', async () => {
      await expect(application.get('/keys/keys/first')).resolves.toMatchObject({
        body: { said: ['first'] },
      });

      await sleep(KEY_MS);

      await expect(application.get('/keys/keys/second')).resolves.toMatchObject({
        body: { said: ['second'] },
      });
    });

    it('are the same for a request that asks a group again, until it deletes the key', async () => {
      await expect(application.get('/asking-again/keys/again')).resolves.toMatchObject({
        body: { said: [true, false] },
      });
    });

    it('run a job again that has failed, where the application has it so', async () => {
      const answers = await visits('/failing-once/retries');

      expect(answers).toStrictEqual(answers.map(() => ANSWER));
    });

    it('hand a batch on once it is due, after the request that nothing waited in', async () => {
      await expect(application.get('/leaving/batches')).resolves.toMatchObject({ status: 200 });

      await wait(() => timesHeard('/batch/3') === 1, 'the batch');
    });

    it('count in Redis over a connection of the request that asks, and clear it once', async () => {
      const answers = await visits('/asking/counts-in-redis');

      expect(answers.map(({ body }) => body)).toMatchObject(
        answers.map(() => ({ said: ['said', 'said', 'said'] })),
      );
      await expect(application.get('/told/cleared')).resolves.toMatchObject({ body: 1 });
    });
  },
);
