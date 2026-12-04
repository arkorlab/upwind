import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const TIMEOUT_MS = 15_000;
const LOG_POLL_MS = 25;
const CANCEL_TIMEOUT_MS = 5000;

/** A TCP reset after a flush is an unambiguous disconnect. A FIN can be a client half-close. */
export async function disconnectAfterFlush(origin: URL): Promise<void> {
  const socket = connect({
    host: origin.hostname,
    port: Number(origin.port),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  socket.write(
    `GET /site/api/stream?cancel=1 HTTP/1.1\r\nHost: ${origin.host}\r\nAccept-Encoding: identity\r\n\r\n`,
  );
  socket.setEncoding('utf8');
  let received = '';
  try {
    for await (const chunk of socket) {
      received += String(chunk);
      if (!received.includes('first\n')) continue;
      assert.match(received, /^HTTP\/1\.1 200 /u);
      assert.ok(!received.includes('cancellation timeout'));
      socket.resetAndDestroy();
      return;
    }
    assert.fail('Stream ended before its first flush');
  } finally {
    socket.destroy();
  }
}

export async function cancellationLogged(lines: readonly string[], marker: string): Promise<void> {
  const until = Date.now() + CANCEL_TIMEOUT_MS;
  while (lines.every((line) => !line.includes(marker))) {
    assert.ok(Date.now() < until, `Did not observe stream cancellation: ${marker}`);
    await delay(LOG_POLL_MS);
  }
}
