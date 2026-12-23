import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const script = fileURLToPath(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(new URL('../package.json', import.meta.url));
const cases = ['unset', 'empty', 'explicit', 'vercel', 'cli', 'cli-opt-out'];
const CHILD_TIMEOUT_MS = 15_000;

/** Bound retained diagnostics and replace fixture paths without changing the thrown error. */
export function caseFailure(error, stdout = '', directory = '') {
  const clean = (value, limit) => {
    let text = String(value ?? '').replaceAll(root, '[website]/');
    if (directory !== '') text = text.replaceAll(directory, '[adapter-control]');
    return text
      .replace(/\p{Cc}/gu, (character) =>
        character === '\n' || character === '\t' ? character : '',
      )
      .slice(0, limit);
  };
  return {
    message: clean(error instanceof Error ? error.message : error, 2048),
    stdout: clean(error?.stdout ?? stdout, 4096),
    stderr: clean(error?.stderr, 4096),
  };
}

/** Each child loads both the source config and Next's installed configuration loader afresh. */
async function checkOne(name, explicitAdapter) {
  assert.ok(cases.includes(name), 'unknown adapter selection case');
  const raw = (await import(pathToFileURL(path.join(root, 'next.config.ts')).href)).default;
  const installed = require.resolve('@stayingupwind/adapter');
  const fallback = name === 'unset' || name === 'empty';
  const siteAdapter = path.join(root, 'scripts/site-adapter.mjs');
  const configured = name === 'cli' ? siteAdapter : fallback ? installed : undefined;
  assert.equal(raw.adapterPath, configured, 'source config selection');
  const { default: loadConfig } = require('next/dist/server/config');
  const { PHASE_PRODUCTION_BUILD } = require('next/constants');
  const effective = await loadConfig(PHASE_PRODUCTION_BUILD, root, { silent: true });
  const expected =
    configured ??
    (name === 'cli-opt-out' ? installed : name === 'explicit' ? explicitAdapter : undefined);
  assert.equal(effective.adapterPath, expected, 'Next.js adapter selection');
  assert.equal(
    globalThis.__upwindSiteAdapterConfig,
    name === 'explicit' ? true : undefined,
    'the explicit adapter modifyConfig hook was not selected',
  );
  const selection = name === 'cli' ? 'site-storage' : fallback ? 'project-installed' : 'omitted';
  return {
    name,
    status: 'success',
    sourceAdapter: selection,
    effectiveAdapter: configured ? selection : expected ? 'explicit-environment' : 'none',
    explicitModifyConfigCalled: globalThis.__upwindSiteAdapterConfig === true,
  };
}

/** Retain each result and a primary failure without running a build or contacting a host. */
async function main(output) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'website-adapter-config-'));
  const adapter = path.join(directory, 'adapter.mjs');
  const config = await readFile(path.join(root, 'next.config.ts'));
  const proof = {
    status: 'running',
    nextVersion: require('next/package.json').version,
    configSha256: createHash('sha256').update(config).digest('hex'),
    cases: [],
  };
  let failure;
  try {
    await writeFile(
      adapter,
      `export default {
  name: 'website-config-control',
  modifyConfig(config) {
    globalThis.__upwindSiteAdapterConfig = true;
    return config;
  }
};\n`,
    );
    for (const name of cases) {
      const env = { ...process.env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' };
      delete env.NEXT_ADAPTER_PATH;
      delete env.VERCEL;
      if (name === 'empty') env.NEXT_ADAPTER_PATH = '';
      if (name === 'explicit') env.NEXT_ADAPTER_PATH = adapter;
      if (name === 'vercel') env.VERCEL = '1';
      if (name === 'cli' || name === 'cli-opt-out') {
        env.NEXT_ADAPTER_PATH = require.resolve('@stayingupwind/adapter');
        env.UPWIND_BUILD_SPLIT_ROUTING = '1';
        env.UPWIND_CACHE_HOST_MODULE = adapter;
        delete env.UPWIND_UNSHIPPED_PRERENDER_BODIES;
        if (name === 'cli-opt-out') env.UPWIND_UNSHIPPED_PRERENDER_BODIES = 'none';
      }
      let stdout = '';
      try {
        stdout = execFileSync(process.execPath, [script, '--case', name, adapter], {
          cwd: root,
          env,
          encoding: 'utf8',
          timeout: CHILD_TIMEOUT_MS,
          maxBuffer: 1024 * 1024,
        });
        proof.cases.push(JSON.parse(stdout));
      } catch (error) {
        failure ??= error;
        proof.cases.push({ name, status: 'failed', error: caseFailure(error, stdout, directory) });
      }
    }
    proof.status = failure === undefined ? 'success' : 'failed';
  } catch (error) {
    failure ??= error;
    proof.status = 'failed';
  } finally {
    try {
      await mkdir(path.dirname(output), { recursive: true });
      await writeFile(output, `${JSON.stringify(proof, null, 2)}\n`);
    } catch (error) {
      if (failure === undefined) failure = error;
      else console.error('Adapter selection proof could not also be saved.');
    }
    try {
      await rm(directory, { recursive: true, force: true });
    } catch (error) {
      if (failure === undefined) failure = error;
      else console.error('Adapter selection temporary files could not also be removed.');
    }
  }
  if (failure !== undefined) throw failure;
  console.log(`Website adapter selection: ${String(proof.cases.length)} cases passed.`);
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === script) {
  if (process.argv[2] === '--case') {
    console.log(JSON.stringify(await checkOne(process.argv[3], process.argv[4])));
  } else {
    assert.ok(process.argv[2] !== undefined, 'provide an output JSON path');
    await main(path.resolve(process.argv[2]));
  }
}
