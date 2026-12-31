import { getRun } from 'workflow/api';

/** What a run has streamed and still streams, as text, from the chunk `?from=` names. */
export async function GET(request, { params }) {
  const { id } = await params;
  const { searchParams } = new URL(request.url);
  const readable = getRun(id).getReadable({
    namespace: searchParams.get('namespace') ?? undefined,
    startIndex: Number(searchParams.get('from') ?? 0),
  });
  return new Response(readable.pipeThrough(new TextEncoderStream()), {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}
