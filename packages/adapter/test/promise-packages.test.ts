import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PIPELINES, type RunningApplication, startApplication } from './database-application.ts';

/**
 * An application on packages that make their promises with one of these, as `unzipper` does with
 * Bluebird. Each keeps the callbacks of all of them in one queue, whichever request is served.
 */
const APPLICATION = `
import Bluebird from 'bluebird';
import es6 from 'es6-promise';
import RSVP from 'rsvp';

const PROMISES = { bluebird: Bluebird, 'es6-promise': es6.Promise, rsvp: RSVP.Promise };

export async function route(pathname) {
  const [, asked, name] = pathname.split('/');
  const Promised = PROMISES[name];
  if (asked === 'leaving') {
    // Nobody waits for it, and the request is over before a timer.
    Promised.resolve().then(() => {});
    return 'answered';
  }
  const said = [];
  while (said.length < 4) {
    const answer = Promised.resolve(fetch(__SERVER_URL__));
    said.push(await answer.then((response) => response.text()));
  }
  return said;
}
`;

const PACKAGES = ['bluebird', 'es6-promise', 'rsvp'];

const ANSWER = { status: 200, body: ['said', 'said', 'said', 'said'] };

/** How many requests are served at once: enough for one to find the callbacks of another waiting. */
const AT_ONCE = 16;

describe.each(PIPELINES)('promises a package makes, in the %s', { timeout: 60_000 }, (pipeline) => {
  const server = createServer((_request, response) => response.end('said'));
  let application: RunningApplication;

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address() as AddressInfo;
    application = await startApplication(pipeline, {
      source: APPLICATION,
      drivers: Object.fromEntries(PACKAGES.map((name) => [name, name])),
      servers: { __SERVER_URL__: `http://127.0.0.1:${String(port)}` },
    });
  });

  afterAll(async () => {
    await application.close();
    await new Promise((resolve) => {
      server.close(resolve);
    });
  });

  it.each(PACKAGES)(
    'run what waits for one of %s in its own request, whichever others are served',
    async (name) => {
      const asked = Array.from({ length: AT_ONCE }, async () => {
        return await application.get(`/asking/${name}`);
      });

      await expect(Promise.all(asked)).resolves.toStrictEqual(asked.map(() => ANSWER));
    },
  );

  it.each(PACKAGES)(
    'run what waits for one of %s after a request that has ended with some of it to run',
    async (name) => {
      await application.get(`/leaving/${name}`);

      await expect(application.get(`/asking/${name}`)).resolves.toStrictEqual(ANSWER);
    },
  );
});
