import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer as createSecureServer, TLSSocket } from 'node:tls';
import { fileURLToPath } from 'node:url';

import type { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { type Certificate, selfSigned } from './certificate.ts';
import { bundleInlineWorker } from './inline-worker.ts';

// The suite starts workerd, which a loaded machine can take longer than the default to have ready.
vi.setConfig({ testTimeout: 60_000 });

const RUNTIME_SOURCES = fileURLToPath(new URL('../src/', import.meta.url));

/**
 * Has workerd refuse a name given to a connection that is turned to TLS, as Cloudflare does
 * wherever it has rolled this change of workerd's out.
 */
const REFUSED_NAMES = 'workerd-autogate-starttls-reject-expected-server-hostname';

/**
 * The Worker connects to a server as the clients of databases and mail servers do, and answers what
 * came of it. Its name server knows one name, as two addresses of this machine.
 */
const WORKER = `
import dns from 'node:dns';
import net from 'node:net';
import tls from 'node:tls';
import { promisify } from 'node:util';
import { installNamedHosts } from './named-hosts.ts';
import { installTlsConnections } from './tls-connections.ts';

installNamedHosts();
installTlsConnections();

globalThis.fetch = async () =>
  Response.json({
    Status: 0,
    Question: [{ name: 'localhost', type: 1 }],
    Answer: ['127.0.0.1', '127.0.0.2'].map((data) => ({ name: 'localhost', type: 1, TTL: 60, data })),
  });

/** What the server says first, and what is told of its certificate; or why it says nothing. */
async function outcome(connect) {
  try {
    const socket = connect();
    return await new Promise((resolve, reject) => {
      socket.on('error', reject);
      socket.on('data', (said) => {
        resolve({ said: String(said), certificate: socket.getPeerCertificate?.() });
      });
    });
  } catch (error) {
    return { refused: error.message };
  }
}

/** Turns the connection to TLS once the server has said that it does. */
async function turned(port, options, to = { host: 'localhost' }) {
  const { servername } = options;
  const socket = net.connect({ ...to, port, servername });
  return await new Promise((resolve) => {
    socket.once('data', () => resolve(outcome(() => tls.connect({ ...options, socket }))));
  });
}

/** The addresses the application is told for the server, where it looks the name up itself. */
async function lookedUp() {
  return await new Promise((resolve, reject) => {
    dns.resolve4('localhost', (error, addresses) => (error ? reject(error) : resolve(addresses)));
  });
}

/** A \`lookup\` that has looked them up before, and tells of them a while after it is asked. */
async function knowing() {
  const addresses = await lookedUp();
  return (_name, { all }, answer) => {
    const found = addresses.map((address) => ({ address, family: 4 }));
    setImmediate(() => (all ? answer(null, found) : answer(null, addresses[0], 4)));
  };
}

const checkServerIdentity = () => undefined;

/** A check of the application's own, of the one certificate that a server named so has. */
const pinned = (name) => (host, certificate) =>
  host === name && certificate.fingerprint256 !== 'AB:CD' ? new Error('another certificate') : null;

const ROUTES = {
  /** As \`mysql2\` and many a connection string have it: any certificate, for any name. */
  '/unchecked': (port) =>
    outcome(() =>
      tls.connect({ host: 'localhost', port, rejectUnauthorized: false, checkServerIdentity }),
    ),
  '/pinned-for-another': (port) =>
    outcome(() =>
      tls.connect({ host: 'localhost', port, checkServerIdentity: pinned('db.test') }),
    ),
  '/positional': (port) => outcome(() => tls.connect(port, 'localhost', { rejectUnauthorized: false })),
  '/pinned': (port) =>
    outcome(() =>
      tls.connect({ host: 'localhost', port, checkServerIdentity: pinned('localhost') }),
    ),
  '/pinned-positional': (port) =>
    outcome(() =>
      tls.connect(port, 'localhost', { checkServerIdentity: pinned('localhost') }),
    ),
  /** One that would refuse no certificate there is, and looks at each. */
  '/watched': (port) =>
    outcome(() =>
      tls.connect({
        host: 'localhost',
        port,
        checkServerIdentity: (_host, certificate) => void Object.keys(certificate),
      }),
    ),
  /** As the clients of an API do that speak HTTP themselves. */
  '/http1': (port) =>
    outcome(() => tls.connect({ host: 'localhost', port, ALPNProtocols: ['h2', 'http/1.1'] })),
  '/http2': (port) =>
    outcome(() => tls.connect({ host: 'localhost', port, ALPNProtocols: ['h2'] })),
  '/turned': (port) =>
    turned(port, { servername: 'localhost', rejectUnauthorized: false, checkServerIdentity }),
  '/turned-unnamed': (port) => turned(port, {}),
  /** As nodemailer does for a server of one address, whichever way the server encrypts. */
  '/looked-up': async (port) => {
    const [host] = await lookedUp();
    return await outcome(() => tls.connect({ host, port, servername: 'localhost' }));
  },
  '/turned-looked-up': async (port) => {
    const [host] = await lookedUp();
    return await turned(port, { servername: 'localhost' }, { host });
  },
  /** To an address that nothing was looked up for, as behind a tunnel of the application's. */
  '/turned-named': (port) => turned(port, { servername: 'localhost' }, { host: '127.0.0.3' }),
  '/promised': () => promisify(dns.lookup)('localhost', { family: 4 }),
  /** As it does for one of several, which it has a \`lookup\` of its own tell of. */
  '/known': async (port) => {
    const lookup = await knowing();
    return await outcome(() =>
      tls.connect({ host: 'localhost', port, servername: 'localhost', lookup }),
    );
  },
  '/turned-known': async (port) => {
    const lookup = await knowing();
    return await turned(port, { servername: 'localhost' }, { host: 'localhost', lookup });
  },
  /** As a client does that leaves it to Node.js to name the server. */
  '/known-unnamed': async (port) => {
    const lookup = await knowing();
    return await outcome(() => tls.connect({ host: 'localhost', port, lookup }));
  },
  /** One that says no, of an address it was told as well. */
  '/screened': async (port) => {
    const [address] = await lookedUp();
    const lookup = (name, _options, answer) =>
      setTimeout(() => answer(new Error('not to ' + name), address, 4));
    return await outcome(() =>
      tls.connect({ host: 'localhost', port, servername: 'localhost', lookup }),
    );
  },
  /** One that knows of none. */
  '/lost': (port) => {
    const lookup = (_name, _options, answer) => setTimeout(() => answer(null, []));
    return outcome(() => tls.connect({ host: 'localhost', port, lookup }));
  },
  /** Given up before the address is there. */
  '/given-up': async (port) => {
    const asked = Promise.withResolvers();
    const lookup = (_name, _options, answer) => asked.resolve(answer);
    const socket = net.connect({ host: 'localhost', port, lookup });
    const given = outcome(() => socket.destroy(new Error('given up')));
    const answer = await asked.promise;
    answer(null, '127.0.0.1', 4);
    return { ...(await given), isClosed: socket.destroyed };
  },
  /** As Node.js asks one: for every address there is, and for one where a family is named. */
  '/listed': (port) => {
    const lookup = (_name, { all }, answer) =>
      answer(null, all ? ['127.0.0.1', '127.0.0.9'].map((address) => ({ address, family: 4 })) : 'none');
    return outcome(() => net.connect({ host: 'mail.test', port, lookup }));
  },
  '/found': (port) => {
    const lookup = (_name, { all }, answer) => answer(null, all ? 'none' : '127.0.0.1', 4);
    return outcome(() => net.connect({ host: 'mail.test', port, family: 4, lookup }));
  },
  /** One server of many, whichever name it shows a certificate for. */
  '/another-address': (port) =>
    outcome(() => tls.connect({ host: '127.0.0.3', port, servername: 'localhost' })),
};

export default {
  fetch: async (request) => {
    const { pathname, searchParams } = new URL(request.url);
    return Response.json(await ROUTES[pathname](Number(searchParams.get('port'))));
  },
};
`;

/** What the Worker answers of a server it is connected to, and of one it is not. */
const CONNECTED = {
  said: 'hello',
  certificate: { subject: { CN: 'localhost' }, subjectaltname: 'DNS:localhost' },
};
const REFUSED = { refused: expect.any(String) as string };

/** Listens on a port of its own, on any address of this machine. */
async function listening(server: Server): Promise<number> {
  await new Promise<void>((resolve) => {
    server.listen(0, resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

function greet(socket: Socket): void {
  socket.on('error', () => {
    // A client that did not take the certificate: the suite says which ones are to.
  });
  socket.write('hello');
}

describe('a TLS connection made with node:tls', () => {
  let directory: string | undefined;
  const runtimes: Miniflare[] = [];
  const servers: Server[] = [];

  async function serve({ cert, key }: Certificate): Promise<number> {
    const server = createSecureServer({ cert, key }, greet);
    server.on('tlsClientError', () => {
      // As above.
    });
    servers.push(server);
    return await listening(server);
  }

  /** A server that says it is there before it encrypts what it says, as those of mail do. */
  async function serveTurning({ cert, key }: Certificate): Promise<number> {
    const server = createServer((socket) => {
      socket.write('220 ready');
      greet(new TLSSocket(socket, { isServer: true, cert, key }));
    });
    servers.push(server);
    return await listening(server);
  }

  /** Starts workerd with the Worker, and with those of its own changes rolled out that are named. */
  async function start(script: string, changes: string): Promise<Miniflare> {
    vi.stubEnv('MINIFLARE_WORKERD_AUTOGATES', changes);
    const miniflare = await import('miniflare');
    const runtime = new miniflare.Miniflare(
      miniflare.convertV4MiniflareOptions({
        name: 'tls-connections',
        compatibilityDate: '2026-09-15',
        compatibilityFlags: ['nodejs_compat'],
        modules: true,
        script,
        cf: false,
        telemetry: { enabled: false },
        log: new miniflare.Log(miniflare.LogLevel.NONE),
      }),
    );
    runtimes.push(runtime);
    await runtime.ready;
    return runtime;
  }

  let ports: Readonly<Record<'trusted' | 'turning' | 'turningUntrusted' | 'untrusted', number>>;
  /** workerd as Cloudflare runs it, and as anyone does. */
  let hosts: Readonly<Record<'anywhere' | 'cloudflare', Miniflare>>;

  beforeAll(async () => {
    const trusted = selfSigned('localhost');
    const untrusted = selfSigned('localhost');
    ports = {
      trusted: await serve(trusted),
      turning: await serveTurning(trusted),
      turningUntrusted: await serveTurning(untrusted),
      untrusted: await serve(untrusted),
    };
    const { outputFiles } = await bundleInlineWorker({
      stdin: { contents: WORKER, sourcefile: 'tls-worker.ts', resolveDir: RUNTIME_SOURCES },
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2024',
      external: ['node:*'],
    });
    // Miniflare reads which certificates it is to trust besides the public ones as it is loaded.
    directory = await mkdtemp(path.join(tmpdir(), 'upwind-tls-'));
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- A directory of the suite's own.
    await writeFile(path.join(directory, 'trusted.pem'), trusted.cert);
    vi.stubEnv('NODE_EXTRA_CA_CERTS', path.join(directory, 'trusted.pem'));
    const script = outputFiles.map(({ text }) => text).join('');
    hosts = {
      cloudflare: await start(script, REFUSED_NAMES),
      anywhere: await start(script, ''),
    };
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    try {
      await Promise.all(runtimes.map(async (runtime) => runtime.dispose()));
    } finally {
      for (const server of servers) server.close();
      if (directory !== undefined) await rm(directory, { recursive: true, force: true });
    }
  });

  /** What comes of a connection to the server given, as the Worker makes it on \`pathname\`. */
  async function outcome(
    pathname: string,
    server: keyof typeof ports,
    host: keyof typeof hosts = 'cloudflare',
  ): Promise<unknown> {
    const url = `http://app.test${pathname}?port=${String(ports[server])}`;
    const response = await hosts[host].dispatchFetch(url);
    return await response.json();
  }

  it.each([
    '/unchecked',
    '/pinned-for-another',
    '/positional',
    '/looked-up',
    '/known',
    '/known-unnamed',
  ])(
    'is made to a server with a certificate that is taken, and to no other: %s',
    async (pathname) => {
      await expect(outcome(pathname, 'trusted')).resolves.toStrictEqual(CONNECTED);
      await expect(outcome(pathname, 'untrusted')).resolves.toStrictEqual(REFUSED);
    },
  );

  it.each(['/turned', '/turned-unnamed', '/turned-looked-up', '/turned-known'])(
    'is made of a connection to such a server, and of no other: %s',
    async (pathname) => {
      await expect(outcome(pathname, 'turning')).resolves.toStrictEqual(CONNECTED);
      await expect(outcome(pathname, 'turningUntrusted')).resolves.toStrictEqual(REFUSED);
    },
  );

  it('is told to be with the server it was turned to TLS for, where a name is taken', async () => {
    const refused = { refused: expect.stringContaining('expectedServerHostname') as string };

    await expect(outcome('/turned-named', 'turning')).resolves.toStrictEqual(refused);
    await expect(outcome('/turned-named', 'turning', 'anywhere')).resolves.toStrictEqual(CONNECTED);
    await expect(outcome('/turned-named', 'turningUntrusted', 'anywhere')).resolves.toStrictEqual(
      REFUSED,
    );
  });

  it.each(['/pinned', '/pinned-positional', '/watched'])(
    'is refused where the application has a check of its own, which it could not be asked: %s',
    async (pathname) => {
      await expect(outcome(pathname, 'trusted')).resolves.toStrictEqual({
        refused: 'The options.checkServerIdentity option is not implemented',
      });
    },
  );

  it('has the address looked up for it with its family, also where a promise tells of it', async () => {
    await expect(outcome('/promised', 'trusted')).resolves.toStrictEqual({
      address: '127.0.0.1',
      family: 4,
    });
  });

  it('is refused where a lookup of the application refuses the server, or finds none', async () => {
    await expect(outcome('/screened', 'trusted')).resolves.toStrictEqual({
      refused: 'not to localhost',
    });
    await expect(outcome('/lost', 'trusted')).resolves.toStrictEqual(REFUSED);
  });

  it('is not made any more once it is given up, whatever the lookup tells then', async () => {
    await expect(outcome('/given-up', 'trusted')).resolves.toStrictEqual({
      refused: 'given up',
      isClosed: true,
    });
  });

  it.each(['/listed', '/found'])(
    'can be turned from one to a server the application finds itself: %s',
    async (pathname) => {
      await expect(outcome(pathname, 'turning')).resolves.toStrictEqual({ said: '220 ready' });
    },
  );

  it('is made for HTTP/1.1, which a server speaks that is told of no protocol', async () => {
    await expect(outcome('/http1', 'trusted')).resolves.toStrictEqual(CONNECTED);
    await expect(outcome('/http2', 'trusted')).resolves.toStrictEqual({
      refused: 'The options.ALPNProtocols option is not implemented',
    });
  });

  it('is made to an address by its name only where the name was looked up', async () => {
    await expect(outcome('/another-address', 'trusted')).resolves.toStrictEqual(REFUSED);
  });
});
