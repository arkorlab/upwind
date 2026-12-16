/** What became of each body made here, for the check to read. */
const made = [];
/** A body left running gives up by itself at this many chunks. */
const MOST_CHUNKS = 2000;

/**
 * A stream that produces on its own, whatever is read of it, and no `HEAD` beside it: Next.js
 * answers one with this, and sends its headers alone.
 */
export function GET(request) {
  if (request.nextUrl.searchParams.has('made')) return Response.json(made);
  const body = { method: request.method, chunks: 0, cancelled: false };
  made.push(body);
  let timer;
  const stream = new ReadableStream({
    start(controller) {
      timer = setInterval(() => {
        if (body.chunks >= MOST_CHUNKS) {
          clearInterval(timer);
          controller.close();
          return;
        }
        body.chunks += 1;
        controller.enqueue(new Uint8Array(1024));
      }, 1);
    },
    cancel() {
      body.cancelled = true;
      clearInterval(timer);
    },
  });
  return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
}
