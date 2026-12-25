import { clientQuestionsUrl, readClientQuestion } from '@/lib/client-questions.ts';

/**
 * `POST /ask.json`: takes a question from the page for agencies and hands it to wherever this host
 * keeps them (`lib/client-questions.ts`). It answers 200 only once that place has answered 2xx, so
 * "sent" on the page means received, and not that a request left the browser.
 *
 * Nothing of a question is logged or measured here. A request from another site's page is refused:
 * the form is this site's, and a browser says where a `POST` came from.
 */

export const dynamic = 'force-dynamic';

/** A question is two short fields; a larger body is not one. */
const BODY_LIMIT = 16 * 1024;
const FORWARD_DEADLINE_MS = 10_000;

function answer(status: number, problem?: string): Response {
  return Response.json(problem === undefined ? { ok: true } : { ok: false, problem }, {
    status,
    headers: { 'cache-control': 'private, no-store' },
  });
}

export async function POST(request: Request): Promise<Response> {
  const destination = clientQuestionsUrl();
  if (destination === undefined) {
    return answer(503, 'unavailable');
  }
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (origin === null || host === null || new URL(origin).host !== host) {
    return answer(403, 'origin');
  }
  const raw = await request.text();
  if (raw.length > BODY_LIMIT) {
    return answer(413, 'invalid');
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return answer(400, 'invalid');
  }
  const question = readClientQuestion(body);
  if (question === 'trap') {
    return answer(200);
  }
  if (typeof question === 'string') {
    return answer(400, question);
  }
  try {
    const forwarded = await fetch(destination, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(question),
      signal: AbortSignal.timeout(FORWARD_DEADLINE_MS),
    });
    return forwarded.ok ? answer(200) : answer(502, 'unavailable');
  } catch {
    return answer(502, 'unavailable');
  }
}
