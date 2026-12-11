import { inOrder, type Symptom } from './symptoms.ts';

/** `app-static`'s cases that fetch the same URL with new tags, shared by its custom-handler suite. */
const NEW_TAGS = 'app-dir static/dynamic handling new tags have been specified on subsequent fetch';

/** The two pages said to differ answered the same, where `line` of `app-static.test.ts` asks. */
function sameValueAt(line: string): Symptom {
  return inOrder('expect(received).not.toBe(expected)', `app-static.test.ts:${line}:`);
}

/**
 * The readings of a URL fetched again with more tags, whose two assertions move from release to
 * release: `fetched` is the line of the first case's, `revalidated` of the second's, which asks after
 * a `revalidateTag`.
 */
function fetchedAgainAt(fetched: string, revalidated: string) {
  return [
    {
      reading: 'vercel',
      record: 'a-fetch-keyed-by-its-tags',
      symptom: sameValueAt(fetched),
      cases: {
        'test/e2e/app-dir/app-static/app-static.test.ts': [
          `${NEW_TAGS} should not fetch from memory cache`,
        ],
        'test/e2e/app-dir/app-static/app-static-custom-handler.test.ts': [
          `${NEW_TAGS} should not fetch from memory cache`,
        ],
      },
    },
    {
      reading: 'environment',
      record: 'a-cache-handler-of-the-applications-own',
      symptom: sameValueAt(revalidated),
      cases: {
        'test/e2e/app-dir/app-static/app-static-custom-handler.test.ts': [
          `${NEW_TAGS} should not fetch from memory cache after revalidateTag is used`,
        ],
      },
    },
  ] as const;
}

/** As 16.4.3 to 16.4.6 have the two assertions. */
export const FETCHED_AGAIN_16_4 = fetchedAgainAt('167', '189');

/** As 16.5 has them, two lines further down. */
export const FETCHED_AGAIN_16_5 = fetchedAgainAt('169', '191');
