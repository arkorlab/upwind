import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * The deployments `deploy.sh` names under AUDIT_CONTROL=empty: each answers whatever it is asked 404 and
 * nothing else, at a port of its own, so that what a case asked of its application can be counted.
 *
 *   node empty-server.ts <port>
 *
 * On the port it is given, `/deployments?suite=<name>` makes one and answers its URL, and
 * `/requests?suite=<name>` answers how many requests the suite's deployments have had.
 */
const port = Number(process.argv[2]);
if (!Number.isSafeInteger(port) || port < 1) {
  throw new Error('usage: node empty-server.ts <port>');
}

const asked = new Map<string, number>();

function deployment(suite: string): Server {
  return createServer((request, response) => {
    asked.set(suite, (asked.get(suite) ?? 0) + 1);
    // Read to its end, or a client still sending a body sees a reset where it should see the answer.
    request.resume();
    request.on('end', () => {
      response.writeHead(404, { 'content-type': 'text/html; charset=utf-8' }).end();
    });
  });
}

createServer((request, response) => {
  const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
  const suite = searchParams.get('suite') ?? '';
  if (pathname === '/requests') {
    response.end(String(asked.get(suite) ?? 0));
    return;
  }
  const server = deployment(suite);
  server.listen(0, () => {
    response.end(`http://localhost:${String((server.address() as AddressInfo).port)}`);
  });
}).listen(port, () => {
  console.log(`listening on ${String(port)}`);
});
