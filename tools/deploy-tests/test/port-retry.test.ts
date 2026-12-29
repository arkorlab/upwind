import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { serveLocally, stopLocally } from '../src/local-server.ts';

const host = '127.0.0.1';

// Take the port after the harness releases it. Only an actual second bind failure
// emits Wrangler's diagnostic. A subsequent invocation serves a real HTTP response.
const preview = `#!${process.execPath}
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const host = '${host}';
const port = flag => Number(process.argv[process.argv.indexOf(flag) + 1]);
const mode = fs.readFileSync('mode', 'utf8');
if (fs.existsSync('attempted')) {
  http.createServer((req, res) => res.end('second preview')).listen(port('--port'), host, () => {
    console.log('Ready on http://' + host + ':' + port('--port'));
  });
} else {
  fs.writeFileSync('attempted', '');
  if (mode.startsWith('--')) {
    const selected = port(mode);
    const holder = net.createServer().listen(selected, host, () => {
      net.createServer().once('error', error => {
        if (error.code !== 'EADDRINUSE') throw error;
        console.error('Address already in use (' + host + ':' + selected + ').');
        process.exitCode = 1;
        holder.close();
      }).listen(selected, host);
    });
  } else {
    console.error(mode);
    process.exitCode = 1;
  }
}
`;

describe('local OpenNext preview startup', () => {
  let appDir: string;
  let messages: string[];

  function start(mode: string): Promise<string> {
    appDir = mkdtempSync(path.join(os.tmpdir(), 'preview-retry-'));
    messages = [];
    const bin = path.join(appDir, 'node_modules', '.bin');
    const env = path.join(appDir, 'node_modules', '@next', 'env');
    const next = path.join(appDir, 'node_modules', 'next');
    mkdirSync(bin, { recursive: true });
    mkdirSync(env, { recursive: true });
    mkdirSync(next, { recursive: true });
    writeFileSync(path.join(next, 'package.json'), '{}');
    writeFileSync(path.join(env, 'index.js'), 'exports.loadEnvConfig = () => ({combinedEnv:{}})');
    writeFileSync(path.join(bin, 'opennextjs-cloudflare'), preview, { mode: 0o700 });
    writeFileSync(path.join(appDir, 'mode'), mode);
    return serveLocally({
      appDir,
      target: 'opennext',
      deadline: Date.now() + 8000,
      log(message) {
        messages.push(message);
      },
    });
  }

  afterEach(async () => {
    await stopLocally(appDir);
    rmSync(appDir, { recursive: true, force: true });
  });

  it.each(['--port', '--inspector-port'])('recovers after a real collision on %s', async (flag) => {
    const url = new URL(await start(flag));
    url.hostname = host;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(3000),
    });

    await expect(response.text()).resolves.toBe('second preview');
    expect(messages.filter((text) => text.startsWith('preview port collision'))).toHaveLength(1);
    expect(messages.filter((text) => text.startsWith('serving on '))).toHaveLength(2);
  });

  it.each(['unrelated startup failure', 'Address already in use (127.0.0.1:1).'])(
    'propagates %s without a second launch',
    async (message) => {
      await expect(start(message)).rejects.toThrow(message);
      expect(messages.filter((text) => text.startsWith('serving on '))).toHaveLength(1);
    },
  );
});
