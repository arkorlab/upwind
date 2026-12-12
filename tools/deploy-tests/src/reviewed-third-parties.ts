import { inOrder } from './symptoms.ts';

/** How a suite's "renders GTM" fails where Google's script never ran, at `position` of `file`. */
function neverRegisteredAt(file: string, position: string) {
  return inOrder(
    'Error: expect(received).toBe(expected) // Object.is equality\n\n' +
      'Expected: true\nReceived: false\n    at toBe (',
    `/${file}:${position})`,
  );
}

const APP_SUITE = 'test/e2e/app-dir/third-parties/basic.test.ts';
const PAGES_SUITE = 'test/e2e/third-parties/index.test.ts';
const RENDERS = '@next/third-parties basic usage renders';

/**
 * Google's tag manager, whose script the two suites load from Google itself: it answers the container
 * they name, `GTM-XYZ`, with 404. Read only where the same suite's Google Analytics passed: that case
 * renders its scripts the same way, and waits for the one Google still answers to register itself.
 */
export const GOOGLE_TAG_MANAGER = [
  {
    reading: 'upstream',
    record: 'googles-tag-manager',
    symptom: neverRegisteredAt(APP_SUITE, '44:9'),
    beside: [`${RENDERS} GA`],
    cases: { [APP_SUITE]: [`${RENDERS} GTM`] },
  },
  {
    reading: 'upstream',
    record: 'googles-tag-manager',
    symptom: neverRegisteredAt(PAGES_SUITE, '41:9'),
    beside: [`${RENDERS} GA`],
    cases: { [PAGES_SUITE]: [`${RENDERS} GTM`] },
  },
] as const;
