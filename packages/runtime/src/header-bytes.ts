import { isUtf8 } from 'node:buffer';
import type { ServerResponse } from 'node:http';

import { OUTSIDE_ASCII } from './loopback-framing.ts';

/**
 * The header values of one answer, each outside ASCII put into the bytes it goes out as, one
 * character for each: UTF-8, as `flushHeaders` makes of a page's or a route's under `next start`.
 *
 * A Node.js handler's have been through `flushHeaders` once by then, on the loopback server, whose
 * client reads every byte as a character. Encoded once more, `café.txt` goes out as `cafÃ©.txt`. The
 * text of an Edge route's or of a `headers()` rule has not been encoded yet.
 */
export class HeaderBytes {
  #outsideAscii = false;

  of(value: string): string {
    if (!OUTSIDE_ASCII.test(value)) return value;
    this.#outsideAscii = true;
    return isUtf8(Buffer.from(value, 'latin1'))
      ? value
      : Buffer.from(value, 'utf8').toString('latin1');
  }

  /** Sends the headers ahead of the body, a character for a byte. `flushHeaders` encodes them. */
  flush(res: ServerResponse): void {
    if (this.#outsideAscii) res.write('', 'latin1');
    else res.flushHeaders();
  }
}
