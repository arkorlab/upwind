import { StringDecoder } from 'node:string_decoder';

import { RECOVERY_MARKER } from '@stayingupwind/core/request';

/**
 * What an HTML answer says of itself as it is read: whether it ended, and how many parts of it
 * failed. Next.js sends a page's status with its first byte, so a page that fails after that is a
 * 200 all the same — cut short, or whole but for a part React left to the browser and marked with
 * the error's digest: in place where it failed before the page was sent (`<template data-dgst="…">`),
 * and in a script where it failed after (`$RX("B:0","…")`). A page whose shell the edge had sent, and
 * whose rest never came, is closed by the edge with a script that loads it again (`splice/recovery.ts`).
 */

export interface DocumentReading {
  /**
   * Whether it ends with `</html>`, and nothing but whitespace after it. Asked of a page Next.js
   * rendered alone, which always does. A fragment has no end to miss, and HTML lets a file of
   * `public/` or a route's own document leave the tag out.
   */
  readonly ended: boolean;
  /** Whether the edge closed it, with a script that loads the page again: its rest never came. */
  readonly recovered: boolean;
  /** The parts that failed on the server while the page was sent. */
  readonly failedParts: number;
}

/**
 * A failed part's mark, with what its digest begins with. The script's is one of a script: it opens
 * one, or comes after the function it calls, which the first such script defines.
 */
const MARK =
  /(?:<template data-dgst="|(?:<script[^<>]{0,100}>|;)\$RX\("[^"]{0,40}",")([^"]{0,40})/gu;
/** What every page Next.js rendered names: its scripts and styles. */
const RENDERED = /\/_next\/static\/|__next_f|__NEXT_DATA__/u;
const BEGINS = /^(?:<!doctype html|<html)/iu;
/** As much of a document as says whether it is a whole one: `<!doctype html`. */
const START = 14;
/** The digests that are no failure: a part left to the browser, a redirect or a 404 said that way. */
const NOT_A_FAILURE = /^(?:BAILOUT_TO_CLIENT_SIDE_RENDERING|DYNAMIC_SERVER_USAGE|NEXT_)/u;
const END = '</html>';
/** As much of what came before as a mark can begin in. */
const KEPT = 256;

/** Reads a document a chunk at a time, holding none of it but its last few characters. */
export function readDocument(): {
  readonly read: (chunk: Buffer) => void;
  readonly end: () => DocumentReading;
} {
  const decoder = new StringDecoder('utf8');
  let failedParts = 0;
  // What is not yet searched: a mark may be cut by the end of a chunk.
  let text = '';
  // Its first characters and its last, without the whitespace around them, however much there is.
  let start = '';
  let close = '';
  let rendered = false;
  let recovered = false;
  const search = (last: boolean): void => {
    rendered ||= RENDERED.test(text);
    recovered ||= text.includes(RECOVERY_MARKER);
    const until = last ? text.length : Math.max(0, text.length - KEPT);
    for (const mark of text.matchAll(MARK)) {
      if (mark.index < until && !NOT_A_FAILURE.test(mark[1] ?? '')) {
        failedParts += 1;
      }
    }
    text = last ? text : text.slice(until);
  };
  const take = (piece: string): void => {
    text += piece;
    if (start.length < START) {
      start = (start + piece).trimStart().slice(0, START);
    }
    const all = close + piece;
    const solid = all.trimEnd();
    // Whitespace that ends it is kept as one space, so that what follows is not read as joined on.
    close = solid.slice(-END.length) + (solid.length < all.length ? ' ' : '');
  };
  return {
    read: (chunk) => {
      take(decoder.write(chunk));
      search(false);
    },
    end: () => {
      take(decoder.end());
      search(true);
      const whole = close.trimEnd().toLowerCase() === END;
      return {
        ended: whole || !rendered || !BEGINS.test(start),
        recovered,
        // Only React marks a part so: in a page of someone else's, the same text is its own.
        failedParts: rendered ? failedParts : 0,
      };
    },
  };
}
