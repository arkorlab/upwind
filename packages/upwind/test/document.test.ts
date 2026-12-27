import { describe, expect, it } from 'vitest';

import { type DocumentReading, readDocument } from '../src/inspect/document.ts';

/** What a document says of itself, however the chunks it comes in cut it. */

const RENDERED = '<script src="/_next/static/a.js"></script>';

function reading(...chunks: readonly string[]): DocumentReading {
  const document = readDocument();
  for (const chunk of chunks) {
    document.read(Buffer.from(chunk));
  }
  return document.end();
}

describe('a document read a chunk at a time', () => {
  it('is known for a whole one however much whitespace comes first', () => {
    expect(reading(`${' '.repeat(255)}<`, `html>${RENDERED}<body>half`).ended).toBe(false);
  });

  it('is ended however much whitespace comes last', () => {
    const page = `<html>${RENDERED}</html>`;

    expect(reading(page + ' '.repeat(250), '\n'.repeat(600)).ended).toBe(true);
    expect(reading(page.slice(0, -3), page.slice(-3)).ended).toBe(true);
    expect(reading(page, ' ', '<p>more').ended).toBe(false);
  });

  it('counts each failed part once, wherever a chunk cuts its mark', () => {
    const mark = '<script>$RX("B:0","2873")</script>';
    const page = `<html>${RENDERED}${'x'.repeat(300)}${mark}${'y'.repeat(300)}</html>`;

    for (let cut = 0; cut < page.length; cut += 1) {
      expect(reading(page.slice(0, cut), page.slice(cut)).failedParts).toBe(1);
    }
  });

  it('counts the first failed part, whose script defines the function first', () => {
    expect(
      reading(`<html>${RENDERED}<script>$RX=function(b,c){};;$RX("B:0","9")</script></html>`)
        .failedParts,
    ).toBe(1);
  });
});
