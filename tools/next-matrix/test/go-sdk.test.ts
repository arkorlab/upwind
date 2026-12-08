import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { GO_SDK_MODULE, importInstalledGoSdk } from '../src/go-sdk.ts';

const PROXY = `package gate

import (
\t"net/http"
\t"nextjs.org/go/proxy"
\tother "nextjs.org/gopher"
)
`;
const ROUTE = 'package route\n\nimport "nextjs.org/go"\n';

async function put(app: string, file: string, text: string): Promise<void> {
  await mkdir(path.dirname(path.join(app, file)), { recursive: true });
  await writeFile(path.join(app, file), text);
}

function read(app: string, file: string): Promise<string> {
  return readFile(path.join(app, file), 'utf8');
}

async function installSdk(app: string, module: string): Promise<void> {
  await put(app, 'node_modules/next/go/go.mod', `module ${module}\n\ngo 1.21\n`);
  await put(
    app,
    'node_modules/next/go/proxy/proxy.go',
    'package proxy\n\nimport "nextjs.org/go"\n',
  );
}

describe('the Go SDK import of a copied fixture', () => {
  const apps: string[] = [];

  async function fixture(): Promise<string> {
    const app = await mkdtemp(path.join(tmpdir(), 'next-matrix-go-sdk-'));
    apps.push(app);
    await put(app, 'proxy.go', PROXY);
    await put(app, 'app/go/route.go', ROUTE);
    await put(app, 'proxy-path.go.fixture', PROXY);
    await put(app, '.next/server/zz.go', ROUTE);
    return app;
  }

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => rm(app, { recursive: true, force: true })));
  });

  it('keeps nextjs.org/go where the installed release ships it under that path', async () => {
    const app = await fixture();
    await installSdk(app, GO_SDK_MODULE);

    await expect(importInstalledGoSdk(app, app)).resolves.toBe(GO_SDK_MODULE);
    await expect(read(app, 'proxy.go')).resolves.toBe(PROXY);
    await expect(read(app, 'app/go/route.go')).resolves.toBe(ROUTE);
  });

  it('imports next/go in every Go source where the release names it that', async () => {
    const app = await fixture();
    await installSdk(app, 'next/go');

    await expect(importInstalledGoSdk(app, app)).resolves.toBe('next/go');
    await expect(read(app, 'proxy.go')).resolves.toBe(
      PROXY.replace('"nextjs.org/go/proxy"', '"next/go/proxy"'),
    );
    await expect(read(app, 'app/go/route.go')).resolves.toBe(
      ROUTE.replace('nextjs.org/go', 'next/go'),
    );
    // Not Go sources: a file a variant copies in first, an install and a build's output.
    await expect(read(app, 'proxy-path.go.fixture')).resolves.toBe(PROXY);
    await expect(read(app, 'node_modules/next/go/proxy/proxy.go')).resolves.toContain(
      'nextjs.org/go',
    );
    await expect(read(app, '.next/server/zz.go')).resolves.toBe(ROUTE);
  });

  it('leaves the sources alone where the release has no Go SDK', async () => {
    const app = await fixture();

    await expect(importInstalledGoSdk(app, app)).resolves.toBeUndefined();
    await expect(read(app, 'proxy.go')).resolves.toBe(PROXY);
  });

  it('refuses an SDK whose go.mod names no module', async () => {
    const app = await fixture();
    await put(app, 'node_modules/next/go/go.mod', 'go 1.21\n');

    await expect(importInstalledGoSdk(app, app)).rejects.toThrow('names no module');
  });
});
