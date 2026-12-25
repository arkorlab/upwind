/** A Function of the application's, as the edge is bound to it. */
export interface FunctionService {
  fetch(request: Request): Promise<Response>;
}

export function isFunctionService(value: unknown): value is FunctionService {
  return typeof value === 'object' && value !== null && 'fetch' in value;
}

/**
 * The Function's answer to `request`, and what became of the request said where it has none.
 *
 * A visitor sees a 502 that names no reason, the edge's own for an application it could not reach, and
 * nothing else of this machine would say one: a request that hangs — on a connection another request
 * opened, on a promise nobody settles — is ended by workerd without a word in the log.
 */
export async function answerOf(service: FunctionService, request: Request): Promise<Response> {
  try {
    return await service.fetch(request);
  } catch (error) {
    if (!request.signal.aborted) {
      const { pathname } = new URL(request.url);
      const reason = error instanceof Error ? error.message : String(error);
      // eslint-disable-next-line no-console -- the log of the preview, which is where a developer looks.
      console.error(`${request.method} ${pathname} got no answer from the application: ${reason}`);
    }
    throw error;
  }
}
