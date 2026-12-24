import { getRun } from 'workflow/api';

export async function GET(_request, { params }) {
  const { id } = await params;
  const run = getRun(id);
  const status = await run.status;
  return Response.json({
    status,
    ...(status === 'completed' && { returnValue: await run.returnValue }),
  });
}
