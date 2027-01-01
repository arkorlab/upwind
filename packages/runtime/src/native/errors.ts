export const MAX_TIMEOUT_MS = 2_147_483_647;

export type NodeBridgeErrorCode = 'capacity' | 'headers-timeout' | 'closing';

/** Expected admission/deadline failures a native host can map to HTTP 503 or 504. */
export class NodeBridgeError extends Error {
  override readonly name = 'NodeBridgeError';
  readonly code: NodeBridgeErrorCode;

  constructor(code: NodeBridgeErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

export function boundedInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0 || value > MAX_TIMEOUT_MS) {
    throw new RangeError(`${name} must be a positive bounded integer`);
  }
  return value;
}

export function assertBodyAvailable(request: Request): void {
  if (request.bodyUsed || request.body?.locked === true) {
    throw new TypeError('native invocation requires an unused request body');
  }
}

export function errorOf(error: unknown): Error {
  return error instanceof Error ? error : new Error('native invocation failed', { cause: error });
}

export function defaultReport(error: unknown): void {
  // eslint-disable-next-line no-console
  console.error('next-runtime: native handler failed', error);
}

export async function reportSafely(
  report: (error: unknown) => unknown,
  error: unknown,
): Promise<void> {
  try {
    await report(error);
  } catch {
    // A reporter cannot turn a handled transport failure into an unhandled rejection.
  }
}
