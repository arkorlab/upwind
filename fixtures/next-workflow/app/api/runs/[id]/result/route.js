import { getRun } from 'workflow/api';

/** What a run came to, once it has: its value, or the error it is reported with. */
export async function GET(_request, { params }) {
  const { id } = await params;
  const run = getRun(id);
  try {
    return Response.json({ value: await run.returnValue, status: await run.status });
  } catch (error) {
    const { message, name } = error;
    return Response.json({ error: { message, name }, status: await run.status });
  }
}
