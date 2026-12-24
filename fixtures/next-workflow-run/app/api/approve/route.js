import { resumeHook } from 'workflow/api';

import { APPROVAL } from '../../../workflows/greet.js';

export async function POST(request) {
  const { runId } = await resumeHook(APPROVAL, await request.json());
  return Response.json({ runId });
}
