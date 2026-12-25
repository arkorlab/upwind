import { Buffer } from 'node:buffer';
import tls from 'node:tls';

import { beforeAll, describe, expect, it } from 'vitest';

import { installTlsOptions } from '../../src/tls-options.ts';

/**
 * `tls.connect()` inside workerd, as undici calls it for every server it reaches over HTTPS: with the
 * protocols it can speak, and a listener for the session of the connection.
 */

/** Nothing listens here: a connection that is begun is all these ask for. */
const NOWHERE = { host: '127.0.0.1', port: 9 };

function begun(options: tls.ConnectionOptions): tls.TLSSocket {
  const socket = tls.connect(options);
  socket.on('error', () => {
    // Refused, or destroyed below before it was: neither is what is asked here.
  });
  return socket;
}

describe('installTlsOptions', () => {
  beforeAll(installTlsOptions);

  it.each([[['http/1.1']], [['http/1.1', 'h2']], [['h2', 'http/1.1']]])(
    'begins a connection for a client that offers %j',
    (protocols) => {
      const socket = begun({ ...NOWHERE, ALPNProtocols: protocols });
      socket.destroy();

      expect(socket).toBeInstanceOf(tls.TLSSocket);
    },
  );

  it.each([[['h2']], [['postgresql']], [Buffer.from('\bhttp/1.1')]])(
    'leaves %j to workerd, which refuses a list of protocols',
    (protocols) => {
      expect(() => tls.connect({ ...NOWHERE, ALPNProtocols: protocols })).toThrow(
        'The options.ALPNProtocols option is not implemented',
      );
    },
  );

  it('tells a client of a session only what is one', () => {
    const socket = begun(NOWHERE);
    const told: unknown[] = [];
    socket.on('session', (session) => {
      told.push(session);
    });
    // The port workerd announces as one, and the bytes Node.js does.
    const heard = [socket.emit('session', NOWHERE.port), socket.emit('session', Buffer.from('s'))];
    socket.destroy();

    expect(heard).toStrictEqual([false, true]);
    expect(told).toStrictEqual([Buffer.from('s')]);
  });

  it('goes on taking a port and a host ahead of the options', () => {
    const socket = tls.connect(NOWHERE.port, NOWHERE.host, { ALPNProtocols: ['http/1.1'] });
    socket.on('error', () => {
      // As above.
    });
    socket.destroy();

    expect(socket).toBeInstanceOf(tls.TLSSocket);
  });
});
