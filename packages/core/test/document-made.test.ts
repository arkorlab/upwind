import { describe, expect, it } from 'vitest';

import {
  DOCUMENT_ASKED_HEADER,
  type DocumentMade,
  documentMadeValue,
  parseDocumentMade,
} from '../src/paas/document-made.ts';
import { PLATFORM_REQUEST_HEADERS } from '../src/paas/index.ts';

/** How a Function tells the edge which bytes of a document were stored before the request came. */

const MADE: readonly [DocumentMade, string][] = [
  [{ kind: 'rendered' }, 'rendered'],
  [{ kind: 'stored' }, 'stored'],
  [{ kind: 'stored', bytes: 0 }, 'stored=0'],
  [{ kind: 'stored', bytes: 5120 }, 'stored=5120'],
];

describe('what a document was made of', () => {
  it.each(MADE)('is written and read back: %j', (made, value) => {
    expect(documentMadeValue(made)).toBe(value);
    expect(parseDocumentMade(value)).toStrictEqual(made);
  });

  /** Whatever says it in another way is another program: nothing it says is acted on. */
  it.each([
    null,
    '',
    'stored=',
    'stored=-1',
    'stored=1.5',
    'stored=1e3',
    'stored=9007199254740993',
    'stored=12 ',
    'rendered=4',
    'stored, stored',
    'built',
  ])('is nothing where the header says %j', (value) => {
    expect(parseDocumentMade(value)).toBeUndefined();
  });

  /** The question is the edge's to ask: a visitor's own is taken off with its other headers. */
  it('is asked by a header no visitor can send', () => {
    expect(PLATFORM_REQUEST_HEADERS).toContain(DOCUMENT_ASKED_HEADER);
  });
});
