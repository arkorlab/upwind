import { createHook, sleep } from 'workflow';

/** The token of the hook a run waits on (`app/api/approve/route.js`). */
export const APPROVAL = 'greet-approval';

async function shout(name) {
  'use step';
  return `HELLO ${name.toUpperCase()}`;
}

async function sign(text, by) {
  'use step';
  return `${text}, ${by}`;
}

/** A step, a sleep, a hook and a step: each of the ways a run goes on in a delivery of its own. */
export async function greet(name) {
  'use workflow';
  const loud = await shout(name);
  await sleep('1s');
  const { by } = await createHook({ token: APPROVAL });
  return sign(loud, by);
}
