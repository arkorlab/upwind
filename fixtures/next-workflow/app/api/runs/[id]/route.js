import { getRun } from 'workflow/api';

/** How a run stands. */
export async function GET(_request, { params }) {
  const { id } = await params;
  const run = getRun(id);
  if (!(await run.exists)) {
    return Response.json({ error: `there is no run ${id}` }, { status: 404 });
  }
  return Response.json({ status: await run.status });
}
