import { goHandlerOf } from './entries.ts';
import type { Resolved } from './outputs.ts';
import { invokeEntry, notFoundResponse, type RoutedInput } from './serve.ts';

/** Go app routes are always dynamic. Each generated entry selects a handler by its build-time id. */
export async function serveGoRoute(input: RoutedInput, resolved: Resolved): Promise<Response> {
  const handler = await goHandlerOf(input, resolved.route);
  if (handler === undefined) return notFoundResponse();
  return invokeEntry(input, { kind: 'edge', handler }, resolved.url);
}
