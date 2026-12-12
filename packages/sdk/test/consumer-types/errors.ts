import {
  captureException,
  setErrorFilter,
  type CaptureContext,
  type ErrorFilter,
  type ErrorReportHint,
  type ErrorTags,
} from '@stayingupwind/sdk/errors';

/** Caught values have type unknown, including values thrown by third-party code. */
export const reportCaughtValue: (error: unknown) => void = captureException;

/** A context is optional, and its tags are string labels. */
export function reportTagged(error: unknown): void {
  const tags: ErrorTags = { area: 'checkout', step: 'payment' };
  const context: CaptureContext = { tags };
  captureException(error, context);
  captureException(error, {});
  // @ts-expect-error A tag's value is a string label, never a number.
  captureException(error, { tags: { attempt: 2 } });
}

/** An application's own check, which may take a while. */
declare function isExpected(error: unknown): Promise<boolean>;

/** A filter can answer at once, or leave the answer to the host with `undefined`. */
export const ignoreAborts: ErrorFilter = (error) =>
  error instanceof DOMException && error.name === 'AbortError' ? false : undefined;

/** Or answer later: the host reports nothing until it has the answer. */
export const askFirst: ErrorFilter = async (error, hint: ErrorReportHint) =>
  hint.handled || !(await isExpected(error));

/** One filter at a time, and `undefined` removes it. */
export function filterExpectedErrors(): void {
  setErrorFilter(ignoreAborts);
  setErrorFilter(askFirst);
  setErrorFilter(undefined);
}
