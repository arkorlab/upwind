import type { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';

/**
 * An SSH server as far as a suite's connections need one: ssh2's own, on Node.js and on a free port
 * of the loopback interface, with a host key and a password made as it starts. Whatever command a
 * client runs is answered with what the client sends it, and every path of its SFTP is `DIRECTORY`.
 */

/** ssh2 publishes no types; as much of it as the server is written with. */
interface Ssh2 {
  readonly Server: new (
    options: { readonly hostKeys: readonly string[] },
    onConnection: (connection: EventEmitter) => void,
  ) => EventEmitter & {
    address(): AddressInfo;
    close(callback: () => void): void;
    listen(port: number, host: string, callback: () => void): void;
  };
  readonly utils: { generateKeyPairSync(type: 'ed25519'): { readonly private: string } };
}
interface Authentication {
  readonly method: string;
  readonly password?: string;
  accept(): void;
  reject(methodsLeft: readonly string[]): void;
}
interface Channel extends Duplex {
  exit(code: number): void;
}
interface Sftp extends EventEmitter {
  name(request: number, names: readonly { readonly filename: string }[]): void;
}

const { Server, utils } = createRequire(import.meta.url)('ssh2') as Ssh2;

export const DIRECTORY = '/home/upwind';

export interface SshServer {
  /** What a client connects with. */
  readonly account: {
    readonly host: string;
    readonly port: number;
    readonly username: string;
    readonly password: string;
  };
  close(): Promise<void>;
}

function session(started: EventEmitter): void {
  started.on('exec', (accept: () => Channel) => {
    const channel = accept();
    channel.pipe(channel, { end: false });
    channel.on('end', () => {
      channel.exit(0);
      channel.end();
    });
  });
  started.on('sftp', (accept: () => Sftp) => {
    const sftp = accept();
    sftp.on('REALPATH', (request: number) => {
      sftp.name(request, [{ filename: DIRECTORY }]);
    });
  });
}

export async function startSshServer(): Promise<SshServer> {
  const password = crypto.randomUUID();
  const hostKeys = [utils.generateKeyPairSync('ed25519').private];
  const server = new Server({ hostKeys }, (connection) => {
    connection.on('error', () => {
      // A client that refuses the host key hangs up, and says so first.
    });
    connection.on('authentication', (asked: Authentication) => {
      if (asked.method === 'password' && asked.password === password) asked.accept();
      else asked.reject(['password']);
    });
    connection.on('session', (accept: () => EventEmitter) => {
      session(accept());
    });
  });
  const listening: PromiseWithResolvers<void> = Promise.withResolvers();
  server.listen(0, '127.0.0.1', listening.resolve);
  await listening.promise;
  const { port } = server.address();
  return {
    account: { host: '127.0.0.1', port, username: 'upwind', password },
    async close() {
      const closed: PromiseWithResolvers<void> = Promise.withResolvers();
      server.close(closed.resolve);
      await closed.promise;
    },
  };
}
