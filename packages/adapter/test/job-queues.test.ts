import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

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
import BottleneckLight from 'bottleneck/light.js';
import PQueue from 'p-queue';
import PQueue6 from 'p-queue-6';

const told = {};

function count(name) {
  return () => {
    told[name] = (told[name] ?? 0) + 1;
  };
}

const MAKE = {
  'p-queue'() {
    const queue = new PQueue({ concurrency: 3 });
    queue.concurrency = 1;
    queue.addEventListener('active', count('p-queue'));
    return Object.assign((job) => queue.add(job), { queue });
  },
  'p-queue-6'() {
    const queue = new (PQueue6.default ?? PQueue6)({ concurrency: 1, autoStart: false });
    queue.on('active', count('p-queue-6'));
    queue.start();
    return (job) => queue.add(job);
  },
  bottleneck() {
    const limiter = new Bottleneck({ maxConcurrent: 1 });
    limiter.on('done', count('bottleneck'));
    return (job) => limiter.schedule(job);
  },
  'a-group'() {
    const group = new BottleneckLight.Group({ maxConcurrent: 1 });
    group.on('created', (limiter) => limiter.on('done', count('a-group')));
    return (job) => group.key('writes').schedule(job);
  },
  'a-chain'() {
    const limiter = new Bottleneck({ maxConcurrent: 3 });
    limiter.chain(new Bottleneck({ maxConcurrent: 1 }));
    limiter.on('done', count('a-chain'));
    return limiter.wrap((job) => job());
  },
  retries() {
    const limiter = new Bottleneck({ maxConcurrent: 1 });
    limiter.on('failed', (_error, { retryCount }) => (retryCount === 0 ? 1 : undefined));
    return (job) => limiter.schedule(job);
  },
  batches() {
    const batcher = new Bottleneck.Batcher({ maxTime: 20 });
    batcher.on('batch', (batch) => ask('/batch/' + String(batch.length)));
    return (job) => batcher.add(job);
  },
  'counts-in-redis'() {
    const connection = new Bottleneck.IORedisConnection({ Redis, client: new Redis() });
    const group = new Bottleneck.Group({ connection });
    return (job) => group.key('writes').schedule(job);
  },
};

const made = new Map();

function kept(name) {
  if (!made.has(name)) made.set(name, MAKE[name]());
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
    this[name] = (...args) => {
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

export async function route(pathname) {
  const [, asked, name] = pathname.split('/');
  if (asked === 'told') return told[name];
  const add = kept(name);
  if (asked === 'two-at-once') add.queue.concurrency = 2;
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
    running -= 1;
    return said;
  };
  const jobs = [add(job), add(job), add(job)];
  if (asked === 'leaving') return 'answered';
  return { said: await Promise.all(jobs), most };
}
`;

/** What runs the jobs of a request one at a time. */
const QUEUES = ['p-queue', 'p-queue-6', 'bottleneck', 'a-group', 'a-chain'];

const ANSWER: Answer = { status: 200, body: { said: ['said', 'said', 'said'], most: 1 } };
const JOBS = 3;

/** How many visitors ask at once: enough for one's jobs to wait where another's are run. */
const AT_ONCE = 8;

describe.each(PIPELINES)(
  'queues an application keeps, in the %s',
  { timeout: REQUEST_TIMEOUT_MS },
  (pipeline) => {
    const heard: (string | undefined)[] = [];
    const server = createServer((request, response) => {
      heard.push(request.url);
      response.end('said');
    });
    let application: RunningApplication;

    beforeAll(async () => {
      await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', resolve);
      });
      const { port } = server.address() as AddressInfo;
      application = await startApplication(pipeline, {
        source: APPLICATION,
        drivers: { bottleneck: 'bottleneck', 'p-queue': 'p-queue', 'p-queue-6': 'p-queue-6' },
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

      await expect(application.get(pathname)).resolves.toMatchObject({ body: 'answered' });

      await wait(() => timesHeard(pathname) === JOBS, 'the jobs that were left');
    });

    it('run as many jobs at once as a request says, for itself', async () => {
      await expect(application.get('/two-at-once/p-queue')).resolves.toMatchObject({
        body: { most: 2 },
      });
      await expect(application.get('/asking/p-queue')).resolves.toStrictEqual(ANSWER);
    });

    it('run a job again that has failed, where the application has it so', async () => {
      const answers = await visits('/failing-once/retries');

      expect(answers).toStrictEqual(answers.map(() => ANSWER));
    });

    it('hand a batch on once it is due, after the request that nothing waited in', async () => {
      await expect(application.get('/leaving/batches')).resolves.toMatchObject({ status: 200 });

      await wait(() => timesHeard('/batch/3') === 1, 'the batch');
    });

    it('count in Redis over a connection of the request that asks', async () => {
      const answers = await visits('/asking/counts-in-redis');

      expect(answers).toStrictEqual(
        answers.map(() => ({ status: 200, body: { said: ['said', 'said', 'said'], most: JOBS } })),
      );
    });
  },
);
