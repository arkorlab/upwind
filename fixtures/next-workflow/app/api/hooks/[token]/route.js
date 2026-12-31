import { resumeHook } from 'workflow/api';

/** Give the run that waits on the token what the body holds. */
export async function POST(request, { params }) {
  const { token } = await params;
  try {
    const { runId } = await resumeHook(token, await request.json());
    return Response.json({ runId });
  } catch (error) {
    // Nothing waits on it: not yet, or no longer.
    return Response.json({ error: error.name }, { status: 404 });
  }
}
