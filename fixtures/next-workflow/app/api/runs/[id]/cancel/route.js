import { getRun } from 'workflow/api';

export async function POST(_request, { params }) {
  const { id } = await params;
  await getRun(id).cancel();
  return Response.json({ status: await getRun(id).status });
}
