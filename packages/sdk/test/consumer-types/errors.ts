import { captureException } from '@stayingupwind/sdk/errors';

/** Caught values have type unknown, including values thrown by third-party code. */
export const reportCaughtValue: (error: unknown) => void = captureException;
