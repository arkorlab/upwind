import { buffer } from 'node:stream/consumers';

import { describe, expect, it } from 'vitest';

import { type HandedWebSocket, WebSocketFrames } from '../src/websocket-frames.ts';

/** The frames a client sends, unmasked: a text, and the end of the connection with a code. */
const HELLO = Buffer.from([0x81, 0x02, 0x68, 0x69]);
const CLOSING = Buffer.from([0x88, 0x02, 0x0f, 0xa2]);

/**
 * A WebSocket as workerd hands it over, whose server is gone as soon as it is sent something:
 * workerd has heard of that, and not of what the server has answered.
 */
class LostWebSocket extends EventTarget {
  readonly sent: unknown[] = [];
  readyState: number = WebSocket.OPEN;

  #lose(): void {
    this.readyState = WebSocket.CLOSED;
    this.dispatchEvent(new Event('error'));
    this.dispatchEvent(Object.assign(new Event('close'), { code: 1006, reason: '' }));
  }

  accept(): void {
    this.dispatchEvent(new MessageEvent('message', { data: 'hi' }));
  }

  send(message: unknown): void {
    this.sent.push(message);
    this.#lose();
  }

  close(code: number): void {
    this.sent.push(code);
    this.#lose();
  }
}

/** What there is to read of a connection that is lost once it has written `frame`. */
async function readAfter(frame: Buffer): Promise<{ read: Buffer; sent: unknown[] }> {
  const webSocket = new LostWebSocket();
  const frames = new WebSocketFrames(webSocket as unknown as HandedWebSocket);
  frames.write(frame);
  return { read: await buffer(frames), sent: webSocket.sent };
}

describe('the frames of a WebSocket that workerd reports lost', () => {
  it('end with the closing one where this side has closed the connection', async () => {
    await expect(readAfter(CLOSING)).resolves.toStrictEqual({
      read: Buffer.concat([HELLO, CLOSING]),
      sent: [4002],
    });
  });

  it('end without it where the connection broke off', async () => {
    await expect(readAfter(HELLO)).resolves.toStrictEqual({ read: HELLO, sent: ['hi'] });
  });
});
