import {
  createHook,
  createWebhook,
  FatalError,
  getStepMetadata,
  getWorkflowMetadata,
  getWritable,
  RetryableError,
  sleep,
} from 'workflow';

/**
 * One workflow for each thing an application asks of the SDK, started by name
 * (`app/api/start/[name]`), and each returning what shows whether it held.
 */

async function add(a, b) {
  'use step';
  return a + b;
}

/** Steps one after another, each given what the one before it returned. */
export async function total(numbers) {
  'use workflow';
  let sum = 0;
  for (const number of numbers) {
    sum = await add(sum, number);
  }
  return { sum, steps: numbers.length };
}

/** Next.js writes the id here as it builds, and `false` where the build was given none. */
async function deployment() {
  'use step';
  return process.env.NEXT_DEPLOYMENT_ID || null;
}

/** A sleep between two steps, each of which says which deployment it ran on. */
export async function nap(seconds) {
  'use workflow';
  const before = await deployment();
  await sleep(`${seconds}s`);
  const after = await deployment();
  return { before, after };
}

/** The same around a wait for whoever knows the token, however long that takes. */
export async function handover(token) {
  'use workflow';
  const before = await deployment();
  const hook = createHook({ token });
  const { by } = await hook;
  const after = await deployment();
  return { before, after, by };
}

async function failsTwice() {
  'use step';
  const { attempt } = getStepMetadata();
  if (attempt < 3) {
    throw new Error(`attempt ${attempt} fails, as it is there to`);
  }
  return attempt;
}

async function asksForTime() {
  'use step';
  const { attempt } = getStepMetadata();
  if (attempt < 2) {
    throw new RetryableError('not yet', { retryAfter: '1s' });
  }
  return attempt;
}

/** Steps that fail and are tried again: at the SDK's own pace, and after a delay the step asks for. */
export async function recover() {
  'use workflow';
  const thrown = await failsTwice();
  const asked = await asksForTime();
  return { thrown, asked };
}

async function refuse(reason) {
  'use step';
  throw new FatalError(reason);
}

/** A step that fails for good, and the run with it. */
export async function fail(reason) {
  'use workflow';
  await refuse(reason);
}

/** A run that waits for whoever knows its token, and goes on with what it was given. */
export async function approval(token) {
  'use workflow';
  const hook = createHook({ token });
  const { approved, by } = await hook;
  return { approved, by, sum: await add(1, 1) };
}

async function tell(url) {
  'use step';
  const writer = getWritable({ namespace: 'address' }).getWriter();
  await writer.write(url);
  writer.releaseLock();
  await getWritable({ namespace: 'address' }).close();
}

/** A run that waits for a request to an address of its own, which it tells in a stream. */
export async function callback() {
  'use workflow';
  const webhook = createWebhook();
  await tell(webhook.url);
  const request = await webhook;
  return { method: request.method, body: await request.text() };
}

async function speak(count) {
  'use step';
  const writer = getWritable().getWriter();
  for (let line = 1; line <= count; line += 1) {
    await writer.write(`line ${line}\n`);
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
  }
  writer.releaseLock();
  await getWritable().close();
  return count;
}

/** A step that streams as it goes to whoever reads the run. */
export async function narrate(count) {
  'use workflow';
  return speak(count);
}

async function about() {
  'use step';
  const { attempt, stepId } = getStepMetadata();
  const { workflowName, workflowRunId } = getWorkflowMetadata();
  return { attempt, stepId, workflowName, workflowRunId };
}

/** What a run and its step are told of themselves. */
export async function introduce() {
  'use workflow';
  const { workflowName, workflowRunId } = getWorkflowMetadata();
  return { run: { workflowName, workflowRunId }, step: await about() };
}
