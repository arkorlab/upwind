import type { NodeBridgeOptions } from './bridge.ts';

const MAX_TIMEOUT_MS = 2_147_483_647;
export const HEADERS_TIMEOUT_ENV = 'UPWIND_NODE_HEADERS_TIMEOUT_MS';

/** The limits an operator sets the native executable. With none of them, the transport has none. */
export function nativeBridgeOptions(
  env: Readonly<Record<string, string | undefined>>,
): NodeBridgeOptions {
  const value = env[HEADERS_TIMEOUT_ENV];
  if (value === undefined || value === '') return {};
  const headersTimeoutMs = /^\d+$/u.test(value) ? Number(value) : NaN;
  if (
    !Number.isSafeInteger(headersTimeoutMs) ||
    headersTimeoutMs <= 0 ||
    headersTimeoutMs > MAX_TIMEOUT_MS
  ) {
    throw new RangeError(
      `${HEADERS_TIMEOUT_ENV} must be a whole number from 1 to ${String(MAX_TIMEOUT_MS)}`,
    );
  }
  return { headersTimeoutMs };
}
