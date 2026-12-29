import { getWorld } from 'workflow/runtime';

/** The newest runs, whichever workflow they are of: what a page that watches them lists. */
export async function GET() {
  const world = await getWorld();
  const { data } = await world.runs.list({
    pagination: { limit: 50, sortOrder: 'desc' },
    resolveData: 'none',
  });
  const runs = data.map(({ runId, status, workflowName }) => {
    return { runId, status, workflowName };
  });
  return Response.json({ runs });
}
