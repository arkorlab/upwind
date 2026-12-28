import { start } from 'workflow/api';

import * as samples from '../../../../workflows/samples.js';

/** Start a workflow of `workflows/samples.js` by its name, with the arguments the body lists. */
export async function POST(request, { params }) {
  const { name } = await params;
  const workflow = Object.hasOwn(samples, name) ? samples[name] : undefined;
  if (workflow === undefined) {
    return Response.json({ error: `there is no workflow ${name}` }, { status: 404 });
  }
  const run = await start(workflow, await request.json());
  return Response.json({ runId: run.runId });
}
