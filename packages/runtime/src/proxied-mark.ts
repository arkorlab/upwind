import { PROXIED_ANSWER_HEADER, PROXIED_ANSWER_VALUE } from '@stayingupwind/core/paas';

import { withHeadersChanged } from './reframe.ts';

/**
 * The mark of another origin's answer to an external rewrite, for the edge to lay what it collected
 * on it as Next.js's proxy has it (`PROXIED_ANSWER_HEADER`). An application's answer may be one it
 * fetched and hands back as it came, with whatever headers that origin gave it, and a header rule
 * may name any: until the answer is delivered, the mark goes by a value of this isolate's own, and
 * one that says anything else is nobody's word. Drawn the first time it is needed, within a
 * request, as a Worker draws no random value outside one.
 */
const drawn: { value?: string } = {};

/** Mark `headers` as those of a proxied answer, on which routing laid the fields `laid` names. */
export function markProxied(headers: Headers, laid: readonly string[]): void {
  drawn.value ??= crypto.randomUUID();
  headers.set(PROXIED_ANSWER_HEADER, [drawn.value, ...laid].join(','));
}

/**
 * `answer` as the Function hands it to the edge: the mark in the words the edge reads, and a header
 * of its name that is not the mark taken off. One that carries neither is passed through untouched.
 */
export function proxiedForTheEdge(answer: Response): Response {
  const said = answer.headers.get(PROXIED_ANSWER_HEADER);
  if (said === null) {
    return answer;
  }
  const [mark, ...laid] = said.split(',');
  return withHeadersChanged(answer, (headers) => {
    headers.delete(PROXIED_ANSWER_HEADER);
    if (mark === drawn.value) {
      headers.set(PROXIED_ANSWER_HEADER, [PROXIED_ANSWER_VALUE, ...laid].join(','));
    }
  });
}
