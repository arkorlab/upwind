import { StringDecoder } from 'node:string_decoder';

/**
 * What an HTML answer says of itself as it is read: whether it ended, and how many parts of it
 * failed. Next.js sends a page's status with its first byte, so a page that fails after that is a
 * 200 all the same — cut short, or whole but for a part React left to the browser and marked with
 * the error's digest: in place where it failed before the page was sent (`<template data-dgst="…">`),
 * and in a script where it failed after (`$RX("B:0","…")`).
 */

export interface DocumentReading {
  /**
   * Whether it ends with `</html>`, and nothing but whitespace after it. Asked of a whole document
   * alone: a fragment, which a route may well answer with, begins with no `<html>` and has no end to
   * miss.
   */
  readonly ended: boolean;
  /** The parts that failed on the server while the page was sent. */
  readonly failedParts: number;
}

/** A failed part's mark, with what its digest begins with. */
const MARK = /(?:<template data-dgst="|\$RX\("[^"]{0,40}",")([^"]{0,40})/gu;
const BEGINS = /^\s*(?:<!doctype html|<html)/iu;
/** The digests that are no failure: a part left to the browser, a redirect or a 404 said that way. */
const NOT_A_FAILURE = /^(?:BAILOUT_TO_CLIENT_SIDE_RENDERING|DYNAMIC_SERVER_USAGE|NEXT_)/u;
const END = /<\/html>\s*$/iu;
/** As much of what came before as a mark or the end can begin in. */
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
  let begun: boolean | undefined;
  const search = (last: boolean): void => {
    if (last || text.length >= KEPT) {
      begun ??= BEGINS.test(text);
    }
    const until = last ? text.length : Math.max(0, text.length - KEPT);
    for (const mark of text.matchAll(MARK)) {
      if (mark.index < until && !NOT_A_FAILURE.test(mark[1] ?? '')) {
        failedParts += 1;
      }
    }
    text = last ? text : text.slice(until);
  };
  return {
    read: (chunk) => {
      text += decoder.write(chunk);
      search(false);
    },
    end: () => {
      text += decoder.end();
      search(true);
      return { ended: begun !== true || END.test(text), failedParts };
    },
  };
}
