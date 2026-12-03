/** Pass a caught exception to the browser host's optional error reporter. */
export function captureException(error: unknown): void {
  try {
    const report = (globalThis as Record<symbol, ((value: unknown) => void) | undefined>)[
      Symbol.for('@stayingupwind/errors/captureException/v1')
    ];
    if (typeof report === 'function') report(error);
  } catch {
    // A failure to report must leave the application's error handling in control.
  }
}
