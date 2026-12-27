import { createServer, type Server, type Socket } from 'node:net';

/**
 * A mail server as far as a suite's messages need one: it takes every sender, every recipient and
 * every message. The subject of each is recorded with the connection it came by, so that a suite can
 * tell which requests shared one.
 */

const CRLF = '\r\n';
const END_OF_MESSAGE = `${CRLF}.${CRLF}`;

export interface RecordedMessage {
  readonly connection: number;
  readonly subject: string | undefined;
}

export interface SmtpWire {
  readonly port: number;
  readonly messages: RecordedMessage[];
  close(): Promise<void>;
}

/** Listen on a free port of the loopback interface. */
export async function startSmtpWire(): Promise<SmtpWire> {
  const messages: RecordedMessage[] = [];
  const sockets = new Set<Socket>();
  let connections = 0;

  const server: Server = createServer((socket) => {
    sockets.add(socket);
    connections += 1;
    const connection = connections;
    let pending = '';
    let isMessage = false;
    const reply = (line: string): void => {
      socket.write(`${line}${CRLF}`);
    };

    /** Takes what `pending` begins with, a command or a message, unless it is not all there yet. */
    function take(): boolean {
      const end = isMessage ? END_OF_MESSAGE : CRLF;
      const at = pending.indexOf(end);
      if (at === -1) return false;
      const taken = pending.slice(0, at);
      pending = pending.slice(at + end.length);
      if (isMessage) {
        isMessage = false;
        messages.push({
          connection,
          subject: /^Subject: (?<of>.*)$/mu.exec(taken)?.groups?.['of'],
        });
        reply('250 taken');
      } else if (taken === 'DATA') {
        isMessage = true;
        reply('354 go ahead');
      } else {
        reply('250 so be it');
      }
      return true;
    }

    socket.on('data', (chunk) => {
      pending += chunk.toString();
      while (take());
    });
    socket.on('error', () => {
      // A connection workerd closed with its request.
    });
    socket.on('close', () => sockets.delete(socket));
    reply('220 a mail server');
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return {
    port: address.port,
    messages,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => {
        server.close(resolve);
      });
    },
  };
}
