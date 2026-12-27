const { appendFileSync } = require('node:fs');
const http = require('node:http');

/**
 * Beside every case of a control run (`setupFilesAfterEnv`, `prepare.ts`): how many assertions it made,
 * how many requests it had the deployment answer, and what a `@gate` of Next.js's did with it. Jest
 * tells a case that passed from one that failed, and not from one that checked nothing.
 */
const file = process.env.AUDIT_CONTROL_RECORDS;
const port = process.env.AUDIT_CONTROL_PORT;
const suite = process.env.AUDIT_CONTROL === 'empty' ? process.env.JEST_SUITE_NAME : undefined;

/** How often the suite's deployments were asked for anything. Not `fetch`, which a suite may replace. */
function requests() {
  return new Promise((resolve) => {
    if (suite === undefined) {
      resolve(0);
      return;
    }
    http
      .get(`http://localhost:${port}/requests?suite=${encodeURIComponent(suite)}`, (response) => {
        let text = '';
        response.on('data', (chunk) => (text += chunk));
        response.on('end', () => resolve(Number(text)));
      })
      .on('error', () => resolve(-1));
  });
}

/** Jest's own state, which has no public name: whether a case is `test.failing`, as a static gate makes it. */
const state = Object.getOwnPropertySymbols(globalThis).find(
  ({ description }) => description === 'JEST_STATE_SYMBOL',
);

let gate;
const nodeConsole = require('console');
const warn = nodeConsole.warn;
nodeConsole.warn = (...args) => {
  const [text] = args;
  if (typeof text === 'string') {
    // The gate's own words (`test/lib/gate/runtime.ts`): it passed a case it did not run, or one that failed.
    if (text.includes('skipped by `@force-gate')) {
      gate = 'not run';
    } else if (text.includes('gated test failed as expected')) {
      gate = 'failed as expected';
    }
  }
  return warn.apply(nodeConsole, args);
};

// A minute, of the suite's own, is what a case that waits for the page to come to something would take.
jest.setTimeout(15_000);

let before = 0;
beforeEach(async () => {
  gate = globalThis[state]?.currentlyRunningTest?.failing === true ? 'failing' : undefined;
  before = await requests();
});
afterEach(async () => {
  const { currentTestName, assertionCalls, testPath } = expect.getState();
  const asked = (await requests()) - before;
  appendFileSync(
    file,
    `${JSON.stringify({ testPath, name: currentTestName, assertions: assertionCalls, requests: asked, gate })}\n`,
  );
});
