import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';

/**
 * The workflows of `fixtures/next-workflow` (`workflows/samples.js`), run through the site that
 * serves them, over HTTP, as its visitors would: started, asked after, resumed, read as they stream,
 * and cancelled. `check-preview.ts` asks this of a preview, and `check-deploy.ts` of a deployment.
 */

const POLL_MS = 500;
/** How long a run may take to come to what is waited for, beside the time it sleeps. */
const SETTLE_MS = 120_000;
/** Longer than anything here holds a request open for. */
const REQUEST_TIMEOUT_MS = 180_000;
const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
/** Runs started at once, to be told apart by what each returns. */
const AT_ONCE = 10;
const NAP_SECONDS = 3;
const SECOND_MS = 1000;
const HOUR_SECONDS = 3600;
const LINES = 10;
/** The chunk a stream is read again from, once it is over: the last two are after it. */
const READ_AGAIN_FROM = 8;
/** Where the Workflow SDK has its deliveries posted, which is the World's alone to post to. */
const FLOW_ROUTE = '/.well-known/workflow/v1/flow';
/** A run that was never started, named as one that was. */
const NO_RUN = 'wrun_01ARZ3NDEKTSV4RRFFQ69G5FAV';

interface Answer {
  readonly status: number;
  readonly body: unknown;
}

/** What a run came to, as `api/runs/[id]/result` answers it. */
interface Ended {
  readonly status: string;
  readonly value?: unknown;
  readonly error?: { readonly name: string; readonly message: string };
}

function requestOf(site: URL, pathname: string, init: RequestInit = {}): Request {
  return new Request(new URL(pathname, site), {
    ...init,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

async function get(site: URL, pathname: string): Promise<Answer> {
  const response = await fetch(requestOf(site, pathname));
  return { status: response.status, body: await response.json() };
}

async function post(site: URL, pathname: string, body: unknown): Promise<Answer> {
  const headers = { 'content-type': 'application/json' };
  const response = await fetch(
    requestOf(site, pathname, { method: 'POST', headers, body: JSON.stringify(body) }),
  );
  return { status: response.status, body: await response.json() };
}

/** Ask until there is an answer that will do. */
async function eventually<T>(what: string, ask: () => Promise<T | undefined>): Promise<T> {
  const until = Date.now() + SETTLE_MS;
  for (;;) {
    const found = await ask();
    if (found !== undefined) {
      return found;
    }
    assert.ok(Date.now() < until, `${what} did not come about in time`);
    await pause(POLL_MS);
  }
}

/** A hook's token that no other run waits on. */
export function uniqueToken(): string {
  return `check-${randomUUID()}`;
}

/** Start a workflow by its name, and say which run it is. */
export async function startRun(
  site: URL,
  workflow: string,
  ...args: readonly unknown[]
): Promise<string> {
  const { body, status } = await post(site, `/api/start/${workflow}`, args);
  assert.equal(status, HTTP_OK, `${workflow} was not started: ${JSON.stringify(body)}`);
  return (body as { readonly runId: string }).runId;
}

export async function statusOf(site: URL, runId: string): Promise<string> {
  const { body } = await get(site, `/api/runs/${runId}`);
  return (body as { readonly status: string }).status;
}

/** Wait until a run has begun: started is not yet running. */
export async function running(site: URL, runId: string): Promise<void> {
  await eventually(`${runId} running`, async () =>
    (await statusOf(site, runId)) === 'running' ? true : undefined,
  );
}

/** What a run came to, once it has: the application holds the request open until then. */
async function resultOf(site: URL, runId: string): Promise<Ended> {
  const { body, status } = await get(site, `/api/runs/${runId}/result`);
  assert.equal(status, HTTP_OK, `the result of ${runId} was answered ${String(status)}`);
  return body as Ended;
}

export async function expectValue(site: URL, runId: string, value: unknown): Promise<void> {
  assert.deepEqual(await resultOf(site, runId), { status: 'completed', value });
}

/** Give the run that waits on the token what it waits for, once it does; which run that is. */
export async function resume(site: URL, token: string, payload: unknown): Promise<string> {
  return eventually(`a run that waits on ${token}`, async () => {
    const { body, status } = await post(site, `/api/hooks/${token}`, payload);
    return status === HTTP_OK ? (body as { readonly runId: string }).runId : undefined;
  });
}

async function inARow(site: URL): Promise<void> {
  const runId = await startRun(site, 'total', [1, 1, 1, 1]);
  await expectValue(site, runId, { sum: 4, steps: 4 });
  assert.equal(await statusOf(site, runId), 'completed');
}

async function atOnce(site: URL): Promise<void> {
  const starts = Array.from({ length: AT_ONCE }, async (_, index) =>
    startRun(site, 'total', [index, 1]),
  );
  const runIds = await Promise.all(starts);
  await Promise.all(
    runIds.map(async (runId, index) => {
      await expectValue(site, runId, { sum: index + 1, steps: 2 });
    }),
  );
}

async function asleep(site: URL, deploymentId: string | null): Promise<void> {
  const began = Date.now();
  const runId = await startRun(site, 'nap', NAP_SECONDS);
  await expectValue(site, runId, { before: deploymentId, after: deploymentId });
  assert.ok(Date.now() - began >= NAP_SECONDS * SECOND_MS, 'a run did not sleep its time out');
}

async function triedAgain(site: URL): Promise<void> {
  await expectValue(site, await startRun(site, 'recover'), { thrown: 3, asked: 2 });
}

async function failed(site: URL): Promise<void> {
  const { error, status } = await resultOf(site, await startRun(site, 'fail', 'as it is there to'));
  assert.equal(status, 'failed');
  assert.equal(error?.name, 'WorkflowRunFailedError');
  assert.match(error.message, /as it is there to/u);
}

async function resumed(site: URL): Promise<void> {
  const token = uniqueToken();
  const runId = await startRun(site, 'approval', token);
  assert.equal(await resume(site, token, { approved: true, by: 'check' }), runId);
  await expectValue(site, runId, { approved: true, by: 'check', sum: 2 });
  const { status } = await post(site, `/api/hooks/${token}`, { approved: true, by: 'too late' });
  assert.equal(status, HTTP_NOT_FOUND, 'a run that is over was resumed');
}

/** The webhook's address is the SDK's to make; it is asked on the site, by its path. */
async function calledBack(site: URL): Promise<void> {
  const runId = await startRun(site, 'callback');
  const told = await fetch(requestOf(site, `/api/runs/${runId}/stream?namespace=address`));
  const { pathname } = new URL(await told.text());
  const answer = await fetch(requestOf(site, pathname, { method: 'POST', body: 'from outside' }));
  await answer.body?.cancel();
  assert.ok(answer.ok, `the webhook answered ${String(answer.status)}`);
  await expectValue(site, runId, { method: 'POST', body: 'from outside' });
}

/** What the workflow streams, a line for each chunk, from the chunk named. */
function linesFrom(chunk: number): string {
  return Array.from({ length: LINES }, (_, index) => `line ${String(index + 1)}\n`)
    .slice(chunk)
    .join('');
}

async function streamed(site: URL): Promise<void> {
  const runId = await startRun(site, 'narrate', LINES);
  const { body } = await fetch(requestOf(site, `/api/runs/${runId}/stream`));
  assert.ok(body !== null, 'a stream was answered with no body');
  const lines = body.pipeThrough(new TextDecoderStream());
  let text = '';
  let parts = 0;
  for await (const part of lines) {
    text += part;
    parts += 1;
  }
  assert.equal(text, linesFrom(0));
  assert.ok(parts > 1, 'a stream was held back until it ended');
  // Kept once it is over, and read from where the reader says.
  const again = await fetch(
    requestOf(site, `/api/runs/${runId}/stream?from=${String(READ_AGAIN_FROM)}`),
  );
  assert.equal(await again.text(), linesFrom(READ_AGAIN_FROM));
  await expectValue(site, runId, LINES);
}

async function toldOfItself(site: URL): Promise<void> {
  const runId = await startRun(site, 'introduce');
  const { value } = await resultOf(site, runId);
  const { run, step } = value as {
    readonly run: { readonly workflowName: string; readonly workflowRunId: string };
    readonly step: Readonly<Record<string, unknown>>;
  };
  assert.equal(run.workflowRunId, runId);
  const { stepId, ...ofStep } = step;
  assert.deepEqual(ofStep, { attempt: 1, ...run });
  assert.equal(typeof stepId, 'string');
}

/** A run is among those the application lists, as it stands: the list hears of an end soon after it. */
async function listed(site: URL): Promise<void> {
  const runId = await startRun(site, 'introduce');
  await eventually(`${runId} listed as completed`, async () => {
    const { body } = await get(site, '/api/runs');
    const { runs } = body as {
      readonly runs: readonly { readonly runId: string; readonly status: string }[];
    };
    return runs.find((run) => run.runId === runId && run.status === 'completed');
  });
}

async function cancelled(site: URL): Promise<void> {
  const runId = await startRun(site, 'nap', HOUR_SECONDS);
  await running(site, runId);
  const { body } = await post(site, `/api/runs/${runId}/cancel`, {});
  assert.deepEqual(body, { status: 'cancelled' });
  const { error, status } = await resultOf(site, runId);
  assert.equal(status, 'cancelled');
  assert.equal(error?.name, 'WorkflowRunCancelledError');
}

/** Nobody outside runs a workflow's steps, or hears of a run there is not. */
async function closed(site: URL): Promise<void> {
  const delivered = await fetch(
    requestOf(site, FLOW_ROUTE, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-workflow-message-attempt': '1',
        'x-workflow-message-id': 'msg_1',
        'x-workflow-queue-name': '__wkf_workflow_total',
      },
      body: JSON.stringify({ runId: NO_RUN }),
    }),
  );
  await delivered.body?.cancel();
  assert.equal(delivered.status, HTTP_NOT_FOUND, `${FLOW_ROUTE} answers outside`);
  assert.equal((await get(site, `/api/runs/${NO_RUN}`)).status, HTTP_NOT_FOUND);
}

type Check = (site: URL, deploymentId: string | null) => Promise<void>;

const CHECKED: Readonly<Record<string, Check>> = {
  'steps in a row': inARow,
  'runs at once': atOnce,
  'a sleep': asleep,
  'steps tried again': triedAgain,
  'a run that fails': failed,
  'a hook': resumed,
  'a webhook': calledBack,
  'a stream': streamed,
  'what a run is told of itself': toldOfItself,
  'the runs there are': listed,
  'a cancellation': cancelled,
  'what is closed': closed,
};

/**
 * Every one of them on what the site serves, side by side; it says each that holds. The id is the one
 * the build was given, which its steps say they ran on: `null` where it was given none, as a build
 * that is not made to be deployed is not.
 */
export async function expectWorkflows(site: URL, deploymentId: string | null): Promise<void> {
  const wrong: Error[] = [];
  await Promise.all(
    Object.entries(CHECKED).map(async ([what, check]) => {
      try {
        await check(site, deploymentId);
        console.log(`check-workflows: ${what}: ok`);
      } catch (error) {
        wrong.push(new Error(`${what}: ${String(error)}`, { cause: error }));
      }
    }),
  );
  if (wrong.length > 0) {
    throw new AggregateError(wrong, wrong.map((error) => error.message).join('\n'));
  }
}
