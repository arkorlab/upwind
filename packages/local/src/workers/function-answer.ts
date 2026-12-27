/** A Function of the application's, as the edge is bound to it. */
export interface FunctionService {
  fetch(request: Request): Promise<Response>;
}

export function isFunctionService(value: unknown): value is FunctionService {
  return typeof value === 'object' && value !== null && 'fetch' in value;
}

/**
 * What the Function answers `request`, and, where it answers nothing, why in the log.
 *
 * Its visitor is told by a 502 that the application could not be reached, and nothing else here says
 * more: a request that waits for what another began, a connection or a promise kept at module scope,
 * is ended by workerd without a line of the application's.
 */
export async function answerOf(service: FunctionService, request: Request): Promise<Response> {
  try {
    return await service.fetch(request);
  } catch (error) {
    if (!request.signal.aborted) {
      const { pathname } = new URL(request.url);
      const reason = error instanceof Error ? error.message : String(error);
      // eslint-disable-next-line no-console -- what the preview prints, which is where its developer looks.
      console.error(`${request.method} ${pathname} got no answer from the application: ${reason}`);
    }
    throw error;
  }
}
