import { startAttemptResponseSchema, type StartWithBody } from '@stayingupwind/host/cache';

import { requestedEntryId } from './entry-identity.ts';

// Below the gateway's entry body limit, including older gateways. A render
// with many headers or tags can still use a separate, larger commit.
const FIRST_GET_REQUEST_BYTES = 16_384;

export function attemptEnvelope(
  scopeId: string,
  request: StartWithBody,
): {
  body: string;
  schema: typeof startAttemptResponseSchema;
} {
  let body = JSON.stringify(request);
  let sent = request.firstGet !== undefined;
  if (sent && new TextEncoder().encode(body).byteLength > FIRST_GET_REQUEST_BYTES) {
    body = JSON.stringify({ ...request, firstGet: undefined });
    sent = false;
  }
  const schema = startAttemptResponseSchema.refine(
    (answer) => {
      if (
        answer.kind === 'leased' &&
        answer.completed !== undefined &&
        (!sent || answer.current !== null)
      )
        return false;
      return answer.entryId === requestedEntryId(scopeId, request.entry);
    },
    { message: 'the attempt was answered for another entry or render', path: ['entryId'] },
  );
  return { body, schema };
}
