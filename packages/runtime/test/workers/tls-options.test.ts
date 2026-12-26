import { Buffer } from 'node:buffer';
import tls from 'node:tls';

import { beforeAll, describe, expect, it, vi } from 'vitest';

import { installTlsOptions } from '../../src/tls-options.ts';

/**
 * `tls.connect()` inside workerd, as undici calls it for every server it reaches over HTTPS, with the
 * protocols it can speak and a listener for the session of the connection, as `mysql2` calls it for
 * every server it reaches over TLS, with a check of the server's name, and as a client that was told
 * not to verify a certificate calls it.
 */

/** Nothing listens here: a connection that is begun is all these ask for. */
const NOWHERE = { host: '127.0.0.1', port: 9 };

/* eslint-disable func-names, func-style, unicorn/no-useless-undefined -- As mysql2 has it, to the letter: it is known by its text, of which a comment inside would be part. */
const OF_MYSQL2 = function () {
  return undefined;
};
/* eslint-enable func-names, func-style, unicorn/no-useless-undefined */

/** The fingerprint a client of its own holds a server to, which no option of workerd's can check. */
const PINNED = 'AB:CD';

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

  it.each([
    ["Node.js's own", tls.checkServerIdentity],
    ['the one of mysql2, which checks nothing', OF_MYSQL2],
    // eslint-disable-next-line unicorn/no-useless-undefined -- As the MongoDB driver has it.
    ['one that returns nothing', () => undefined],
    ['one that returns no error', () => null],
    [
      'one with nothing in it',
      // eslint-disable-next-line @typescript-eslint/no-empty-function -- What a minifier leaves of the first.
      () => {},
    ],
  ])('begins a connection for a client whose check of the name is %s', (_name, check) => {
    const socket = begun({
      ...NOWHERE,
      checkServerIdentity: check as typeof tls.checkServerIdentity,
    });
    socket.destroy();

    expect(socket).toBeInstanceOf(tls.TLSSocket);
  });

  it.each([
    [
      'a check of its own',
      (_host: string, certificate: tls.PeerCertificate) =>
        certificate.fingerprint256 === PINNED ? undefined : new Error('not the pinned one'),
    ],
    ['one that turns every server away', () => new Error('none')],
    [
      'one that answers later',
      // eslint-disable-next-line @typescript-eslint/no-empty-function -- A promise is no `undefined`: Node.js takes it for a refusal of the server.
      async () => {},
    ],
    [
      'one that throws',
      () => {
        throw new Error('none');
      },
    ],
  ])('leaves %s to workerd, which refuses a check of the name', (_name, check) => {
    expect(() =>
      tls.connect({ ...NOWHERE, checkServerIdentity: check as typeof tls.checkServerIdentity }),
    ).toThrow('The options.checkServerIdentity option is not implemented');
  });

  it('verifies for a client that asks for no verification, and says so once', () => {
    const said: unknown[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation((line: unknown) => {
      said.push(line);
    });
    const sockets = [false, 0, false].map((rejectUnauthorized) =>
      begun({ ...NOWHERE, rejectUnauthorized: rejectUnauthorized as boolean }),
    );
    for (const socket of sockets) socket.destroy();
    warn.mockRestore();

    expect(sockets.every((socket) => socket instanceof tls.TLSSocket)).toBe(true);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('`rejectUnauthorized: false` has no effect on Workers');
  });

  it('leaves out every option that is done anyway, and refuses for one that is not', () => {
    const anyway = {
      ALPNProtocols: ['http/1.1'],
      checkServerIdentity: tls.checkServerIdentity,
      rejectUnauthorized: false,
    };
    const socket = begun({ ...NOWHERE, ...anyway });
    socket.destroy();

    expect(socket).toBeInstanceOf(tls.TLSSocket);
    expect(() => tls.connect({ ...NOWHERE, ...anyway, enableTrace: true })).toThrow(
      'The options.enableTrace option is not implemented',
    );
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
