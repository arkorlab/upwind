import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { startEnvironment } from '../../src/start/environment.ts';

const PROCESS_ENV: NodeJS.ProcessEnv = { NODE_ENV: 'production' };
const OPTIONS = { projectDir: path.resolve('site'), envFiles: [] };

function timeoutOf(env: NodeJS.ProcessEnv): string | undefined {
  return env['UPWIND_NODE_KEEP_ALIVE_TIMEOUT'];
}

describe('native start environment', () => {
  it('applies listen defaults after the environment is merged', () => {
    expect(startEnvironment(OPTIONS, {}, PROCESS_ENV)).toStrictEqual({
      ...PROCESS_ENV,
      PORT: '3000',
      UPWIND_NODE_HOSTNAME: '0.0.0.0',
      UPWIND_NODE_CACHE_DIR: path.join(OPTIONS.projectDir, '.upwind/node-cache'),
    });
  });

  it('accepts listen settings and application variables from an environment file', () => {
    expect(
      startEnvironment(
        OPTIONS,
        {
          PORT: '8080',
          UPWIND_NODE_HOSTNAME: '[::1]',
          UPWIND_NODE_ORIGIN: 'https://from-file.example',
          UPWIND_NODE_CACHE_DIR: 'file-cache',
          APPLICATION_SETTING: 'from-file',
        },
        PROCESS_ENV,
      ),
    ).toStrictEqual({
      ...PROCESS_ENV,
      PORT: '8080',
      UPWIND_NODE_HOSTNAME: '::1',
      UPWIND_NODE_ORIGIN: 'https://from-file.example',
      UPWIND_NODE_CACHE_DIR: path.resolve('file-cache'),
      APPLICATION_SETTING: 'from-file',
    });
  });

  it('hands the server a keep-alive timeout: the flag’s, else the process’s, else a file’s', () => {
    const fromFile = { UPWIND_NODE_KEEP_ALIVE_TIMEOUT: '65000' };
    const inherited = { ...PROCESS_ENV, UPWIND_NODE_KEEP_ALIVE_TIMEOUT: '90000' };

    expect(timeoutOf(startEnvironment(OPTIONS, fromFile, PROCESS_ENV))).toBe('65000');
    expect(timeoutOf(startEnvironment(OPTIONS, fromFile, inherited))).toBe('90000');
    expect(
      timeoutOf(startEnvironment({ ...OPTIONS, keepAliveTimeout: 120_000 }, fromFile, inherited)),
    ).toBe('120000');
    expect(timeoutOf(startEnvironment(OPTIONS, {}, PROCESS_ENV))).toBeUndefined();
    expect(() =>
      startEnvironment(OPTIONS, { UPWIND_NODE_KEEP_ALIVE_TIMEOUT: 'never' }, PROCESS_ENV),
    ).toThrow('keep-alive timeout');
  });

  it('gives the inherited environment precedence over files', () => {
    expect(
      startEnvironment(
        OPTIONS,
        {
          PORT: '8080',
          UPWIND_NODE_HOSTNAME: 'file-host',
          UPWIND_NODE_ORIGIN: 'https://file.example',
          UPWIND_NODE_CACHE_DIR: 'file-cache',
        },
        {
          ...PROCESS_ENV,
          PORT: '9090',
          UPWIND_NODE_HOSTNAME: 'process-host',
          UPWIND_NODE_ORIGIN: 'https://process.example',
          UPWIND_NODE_CACHE_DIR: 'process-cache',
        },
      ),
    ).toMatchObject({
      PORT: '9090',
      UPWIND_NODE_HOSTNAME: 'process-host',
      UPWIND_NODE_ORIGIN: 'https://process.example',
      UPWIND_NODE_CACHE_DIR: path.resolve('process-cache'),
    });
  });

  it('gives explicit flags precedence over the inherited environment and files', () => {
    expect(
      startEnvironment(
        {
          ...OPTIONS,
          port: 0,
          hostname: '[::1]',
          origin: 'https://flag.example',
          cacheDir: 'flag-cache',
        },
        {
          PORT: '8080',
          UPWIND_NODE_HOSTNAME: 'file-host',
          UPWIND_NODE_ORIGIN: 'https://file.example',
          UPWIND_NODE_CACHE_DIR: 'file-cache',
        },
        {
          ...PROCESS_ENV,
          PORT: '9090',
          UPWIND_NODE_HOSTNAME: 'process-host',
          UPWIND_NODE_ORIGIN: 'https://process.example',
          UPWIND_NODE_CACHE_DIR: 'process-cache',
        },
      ),
    ).toMatchObject({
      PORT: '0',
      UPWIND_NODE_HOSTNAME: '::1',
      UPWIND_NODE_ORIGIN: 'https://flag.example',
      UPWIND_NODE_CACHE_DIR: path.resolve('flag-cache'),
    });
  });

  it.each(['not-a-port', '-1', '65536'])('rejects the selected environment port %s', (port) => {
    expect(() => startEnvironment(OPTIONS, { PORT: port }, PROCESS_ENV)).toThrow('port');
  });

  it('validates the selected origin after precedence is applied', () => {
    expect(() =>
      startEnvironment(OPTIONS, { UPWIND_NODE_ORIGIN: 'https://file.example/path' }, PROCESS_ENV),
    ).toThrow(
      'UPWIND_NODE_ORIGIN must be an HTTP(S) origin without a path or credentials, like https://app.example; got "https://file.example/path"',
    );
    expect(() =>
      startEnvironment(OPTIONS, { UPWIND_NODE_ORIGIN: 'example.com' }, PROCESS_ENV),
    ).toThrow('UPWIND_NODE_ORIGIN must be an HTTP(S) origin');
    expect(() => startEnvironment({ ...OPTIONS, origin: 'example.com' }, {}, PROCESS_ENV)).toThrow(
      '--origin must be an HTTP(S) origin',
    );
    expect(
      startEnvironment(
        { ...OPTIONS, origin: 'https://flag.example' },
        {
          UPWIND_NODE_ORIGIN: 'invalid',
        },
        PROCESS_ENV,
      ),
    ).toHaveProperty('UPWIND_NODE_ORIGIN', 'https://flag.example');
  });
});
